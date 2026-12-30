import { QueryTypes } from "sequelize";
import { models, sequelize } from "@/infrastructure/db/models.js";
import { buildWiredFeatures } from "@/composition/features.js";
import { MetricRepositorySequelize } from "@/features/metric/infrastructure/persistence/repositories/MetricRepositorySequelize.js";
import { MetricLogRepositorySequelize } from "@/features/metric-log/infrastructure/persistence/repositories/MetricLogRepositorySequelize.js";
import { MetricSettingsRepositorySequelize } from "@/features/metric-settings/infrastructure/persistence/MetricSettingsRepositorySequelize.js";
import {
  TEST_ORG_ID,
  createMetricCategoryRow,
  createMetricLogRow,
  createMetricRow,
  createMetricSettingsRow,
  createUserRow,
  truncateAllTables,
} from "../../helpers/db-fixtures.js";

/**
 * #550 L41 and L42, ADR-0157 and ADR-0158. An edit read a row, changed it and wrote every field
 * back, so of two sent together the later one restored what the other had changed: 43 of 50
 * rounds lost one. Each round here sends two edits of different fields at once, through the wired
 * use cases, and expects both.
 */
const ROUNDS = 50;

describe("two writes sent together", () => {
  const features = buildWiredFeatures();
  let owner: { userId: string; organizationId: string };

  /** How many rounds went wrong: a round answers whether it went right. */
  const rounds = async (round: (i: number) => Promise<boolean>) => {
    let wrong = 0;
    for (let i = 1; i <= ROUNDS; i++) if (!(await round(i))) wrong++;
    return wrong;
  };

  beforeEach(async () => {
    await truncateAllTables();
    const user = await createUserRow();
    owner = { userId: user.id, organizationId: TEST_ORG_ID };
  });

  it("keeps a goal and a display option of the same settings", async () => {
    const metric = await createMetricRow({ userId: owner.userId });
    const { id } = await createMetricSettingsRow({ metricId: metric.id });
    const { updateSettings, updateDisplayOptions } = features.metricSettings;

    const lost = await rounds(async (i) => {
      await Promise.all([
        updateSettings.execute({
          ...owner,
          settingsId: id,
          changes: {
            goalEnabled: true,
            goalType: "cumulative",
            goalValue: i,
          },
        }),
        updateDisplayOptions.execute({
          ...owner,
          settingsId: id,
          displayOptions: { priority: i },
        }),
      ]);
      const row = (await models.MetricSettings.findByPk(id))!;
      return row.goalValue === i && row.displayOptions.priority === i;
    });

    expect(lost).toBe(0);
  });

  it("keeps the mark of a goal and a display option", async () => {
    const metric = await createMetricRow({ userId: owner.userId });
    const { id } = await createMetricSettingsRow({
      metricId: metric.id,
      goalEnabled: true,
      goalType: "cumulative",
      goalValue: 10,
    });
    const { updateGoalAchievement, updateDisplayOptions } =
      features.metricSettings;

    const lost = await rounds(async (i) => {
      await models.MetricSettings.update(
        { isAchieved: false },
        { where: { id } },
      );
      await Promise.all([
        updateGoalAchievement.execute({ ...owner, settingsId: id }),
        updateDisplayOptions.execute({
          ...owner,
          settingsId: id,
          displayOptions: { priority: i },
        }),
      ]);
      const row = (await models.MetricSettings.findByPk(id))!;
      return row.isAchieved && row.displayOptions.priority === i;
    });

    expect(lost).toBe(0);
  });

  it("keeps a name and a description of the same metric", async () => {
    const { id } = await createMetricRow({ userId: owner.userId });
    const { updateMetric } = features.metric;

    const lost = await rounds(async (i) => {
      await Promise.all([
        updateMetric.execute({
          ...owner,
          metricId: id,
          data: { name: `Name ${i}` },
        }),
        updateMetric.execute({
          ...owner,
          metricId: id,
          data: { description: `Description ${i}` },
        }),
      ]);
      const row = (await models.Metric.findByPk(id))!;
      return row.name === `Name ${i}` && row.description === `Description ${i}`;
    });

    expect(lost).toBe(0);
  });

  it("keeps a value and a time of the same log", async () => {
    const metric = await createMetricRow({ userId: owner.userId });
    const { id } = await createMetricLogRow({ metricId: metric.id });
    const { updateLog } = features.metricLog;

    const lost = await rounds(async (i) => {
      const loggedAt = new Date(Date.UTC(2026, 0, 1, 0, i));
      await Promise.all([
        updateLog.execute({ ...owner, logId: id, updates: { logValue: i } }),
        updateLog.execute({ ...owner, logId: id, updates: { loggedAt } }),
      ]);
      const row = (await models.MetricLog.findByPk(id))!;
      return (
        row.logValue === i && row.loggedAt!.getTime() === loggedAt.getTime()
      );
    });

    expect(lost).toBe(0);
  });

  /*
   * The rounds above can go right by luck. Here one edit has read its row and not saved it when a
   * second one comes: the second must wait, and start from what the first saves.
   */
  describe("an edit that comes while another holds the row", () => {
    const someoneWaits = async () => {
      const [{ waiting }] = await sequelize.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        { type: QueryTypes.SELECT },
      );
      return waiting > 0;
    };
    /** Runs `first` in a transaction, with `second` sent between its read and its save. */
    const between = async (
      first: (
        tx: unknown,
        sendTheSecond: () => Promise<void>,
      ) => Promise<unknown>,
      second: () => Promise<unknown>,
    ) => {
      let done = false;
      let sent: Promise<unknown> = Promise.resolve();
      await sequelize.transaction((tx) =>
        first(tx, async () => {
          sent = second().finally(() => {
            done = true;
          });
          while (!done && !(await someoneWaits())) {
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          expect(done).toBe(false);
        }),
      );
      await sent;
    };

    it("waits, for a metric", async () => {
      const { id } = await createMetricRow({ userId: owner.userId });
      const repo = new MetricRepositorySequelize();
      await between(
        async (tx, sendTheSecond) => {
          const metric = await repo.findOwnedByIdForUpdate(
            owner.userId,
            TEST_ORG_ID,
            id,
            tx,
          );
          await sendTheSecond();
          metric.rename("First");
          await repo.save(TEST_ORG_ID, metric, tx);
        },
        () =>
          features.metric.updateMetric.execute({
            ...owner,
            metricId: id,
            data: { description: "Second" },
          }),
      );

      expect(await models.Metric.findByPk(id)).toMatchObject({
        name: "First",
        description: "Second",
      });
    });

    it("waits, for its settings", async () => {
      const metric = await createMetricRow({ userId: owner.userId });
      const { id } = await createMetricSettingsRow({ metricId: metric.id });
      const repo = new MetricSettingsRepositorySequelize();
      await between(
        async (tx, sendTheSecond) => {
          const settings = (await repo.findByIdForUpdate(
            owner.userId,
            TEST_ORG_ID,
            id,
            tx,
          ))!;
          await sendTheSecond();
          settings.updateDetails({ alertEnabled: true, alertThresholds: 7 });
          await repo.save(TEST_ORG_ID, settings, tx);
        },
        () =>
          features.metricSettings.updateDisplayOptions.execute({
            ...owner,
            settingsId: id,
            displayOptions: { priority: 8 },
          }),
      );

      expect(await models.MetricSettings.findByPk(id)).toMatchObject({
        alertThresholds: 7,
        displayOptions: { priority: 8 },
      });
    });

    it("waits, for a log", async () => {
      const metric = await createMetricRow({ userId: owner.userId });
      const { id } = await createMetricLogRow({ metricId: metric.id });
      const repo = new MetricLogRepositorySequelize();
      await between(
        async (tx, sendTheSecond) => {
          const log = (await repo.findByIdForUpdate(
            owner.userId,
            TEST_ORG_ID,
            id,
            tx,
          ))!;
          await sendTheSecond();
          log.setLogValue(7);
          await repo.save(TEST_ORG_ID, log, tx);
        },
        () =>
          features.metricLog.updateLog.execute({
            ...owner,
            logId: id,
            updates: { type: "automatic" },
          }),
      );

      expect(await models.MetricLog.findByPk(id)).toMatchObject({
        logValue: 7,
        type: "automatic",
      });
    });
  });

  /*
   * Whichever goes first: a metric that got there before the delete is emptied by it, and one
   * that comes after is refused. Nobody waits for the other forever, though both take the
   * category and the metric.
   */
  it.each([
    [
      "moved into",
      async (categoryId: string, i: number) => {
        const { id } = await createMetricRow({
          userId: owner.userId,
          name: `Moved ${i}`,
        });
        return () =>
          features.metric.updateMetric.execute({
            ...owner,
            metricId: id,
            data: { categoryId },
          });
      },
    ],
    [
      "saved in",
      async (categoryId: string, i: number) => {
        const { id } = await createMetricRow({
          userId: owner.userId,
          name: `Saved ${i}`,
          categoryId,
        });
        return () =>
          features.metric.updateMetric.execute({
            ...owner,
            metricId: id,
            data: { categoryId, description: `Description ${i}` },
          });
      },
    ],
    [
      "created in",
      async (categoryId: string, i: number) => () =>
        features.metric.createMetric.execute({
          ...owner,
          name: `Created ${i}`,
          defaultUnit: "km",
          isPublic: false,
          categoryId,
        }),
    ],
  ])(
    "leaves no metric in a category deleted while one is %s it",
    async (_label, prepare) => {
      const left = await rounds(async (i) => {
        const category = await createMetricCategoryRow(owner.userId, {
          name: `Category ${i}`,
        });
        const write = await prepare(category.id, i);
        const [written, deleted] = await Promise.allSettled([
          write(),
          features.metricCategory.deleteCategory.execute({
            ...owner,
            categoryId: category.id,
          }),
        ]);
        expect(deleted.status).toBe("fulfilled");
        if (written.status === "rejected") {
          expect(written.reason).toMatchObject({
            message: "Category not found",
          });
        }
        return (
          (await models.Metric.count({
            where: { categoryId: category.id },
          })) === 0
        );
      });

      expect(left).toBe(0);
    },
  );
});
