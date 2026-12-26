import { createRequire } from "module";
import path from "path";
import { QueryTypes, type Transaction } from "sequelize";
import sequelize from "@/config/db.js";
import { METRIC_DISPLAY_TEXT_RULE } from "@/shared/constants/metric-constraints.js";
import {
  createMetricRow,
  createMetricSettingsRow,
  createUserRow,
  truncateAllTables,
} from "../helpers/db-fixtures.js";

/**
 * ADR-0143. The migration runs here on the migrated test database, in a transaction that is
 * always rolled back: undone first, so that a row from before it can be written.
 *
 * Fork note: delete this file with the example domain.
 */
const ROOT = path.resolve(__dirname, "../../..");
const FILE =
  "src/migrations/20261226000001-limit-metric-settings-display-text.cjs";
const MAX = METRIC_DISPLAY_TEXT_RULE.max;

type QueryInterfaceLike = {
  sequelize: {
    transaction: <T>(run: (t: Transaction) => Promise<T>) => Promise<T>;
    query: typeof sequelize.query;
  };
};
const migration = createRequire(path.join(ROOT, "package.json"))(
  path.join(ROOT, FILE),
) as Record<
  "up" | "down",
  (queryInterface: QueryInterfaceLike) => Promise<void>
>;

describe("the migration that limits a metric's display text (ADR-0143)", () => {
  let transaction: Transaction;
  let id: string;

  /** The migration's own transaction becomes the test's, so nothing it does is kept. */
  const run = (direction: "up" | "down") =>
    migration[direction]({
      sequelize: {
        transaction: (work) => work(transaction),
        query: sequelize.query.bind(sequelize),
      },
    });
  const store = (options: object) =>
    sequelize.query(
      'UPDATE "metric_settings" SET "display_options" = :options::jsonb WHERE "id" = :id',
      {
        replacements: { id, options: JSON.stringify(options) },
        transaction,
      },
    );
  const stored = async () => {
    const [row] = await sequelize.query<{ options: object }>(
      'SELECT "display_options" AS options FROM "metric_settings" WHERE "id" = :id',
      { replacements: { id }, type: QueryTypes.SELECT, transaction },
    );
    return row!.options;
  };

  beforeEach(async () => {
    await truncateAllTables();
    const user = await createUserRow();
    const metric = await createMetricRow({ userId: user.id, name: "Weight" });
    ({ id } = await createMetricSettingsRow({ metricId: metric.id }));
    transaction = await sequelize.transaction();
  });

  afterEach(async () => {
    await transaction.rollback();
  });

  const kept = { showOnDashboard: false, priority: 7 };
  const long = "a".repeat(MAX + 1);
  const longest = "\u{1F3A8}".repeat(MAX);

  it.each([
    [
      "both too long",
      { chartType: long, color: long },
      { chartType: "line", color: "#E897A3" },
    ],
    [
      "one too long",
      { chartType: "bar", color: long },
      { chartType: "bar", color: "#E897A3" },
    ],
    [
      "both at the limit",
      { chartType: longest, color: longest },
      { chartType: longest, color: longest },
    ],
    [
      "both empty",
      { chartType: null, color: null },
      { chartType: null, color: null },
    ],
  ])(
    "puts only what is too long back to its default: %s",
    async (_name, before, after) => {
      await run("down");
      await store({ ...kept, ...before });

      await run("up");

      expect(await stored()).toEqual({ ...kept, ...after });
    },
  );

  it.each(["chartType", "color"])(
    "leaves a rule that refuses a longer %s",
    async (field) => {
      await expect(store({ ...kept, [field]: long })).rejects.toThrow(
        /chk_metric_settings_display_text_length/,
      );
    },
  );

  it("can be undone, which takes the rule away", async () => {
    await run("down");
    await store({ ...kept, chartType: long, color: long });
    expect(await stored()).toMatchObject({ chartType: long });
  });
});
