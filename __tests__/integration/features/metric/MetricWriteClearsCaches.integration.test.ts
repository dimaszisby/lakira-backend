import { env } from "@/config/envManager.js";
import { models } from "@/infrastructure/db/models.js";
import { redisClient } from "@/utils/redis-client.js";
import { redisReady } from "../../helpers/redis-ready.js";
import { buildWiredFeatures } from "@/composition/features.js";
import { categoryEntryKey } from "@/features/metric-category/application/cache.constants.js";
import { metricEntryKey } from "@/features/metric/application/cache.constants.js";
import { metricSettingEntryKey } from "@/features/metric-settings/application/cache.constants.js";
import {
  TEST_ORG_ID,
  createMetricCategoryRow,
  createMetricLogRow,
  createMetricRow,
  createMetricSettingsRow,
  createUserRow,
} from "../../helpers/db-fixtures.js";

/**
 * #437 J42 and J43. A metric shows in more than the metric feature's own caches: a category
 * counts it, a settings row and logs belong to it, a chart carries its unit. A metric write
 * cleared its own only, so the rest answered with the old state for up to ten minutes. The other
 * metrics of its category count it too, inside the category their detail carries (#491).
 * `cacheMiddleware` is off under NODE_ENV=test, so this drives the wired use cases against a
 * live Redis when the run opts in, as the category suite does (#424). Built through
 * buildWiredFeatures, so it also proves the composition hands every port in.
 */
const describeRedis = env.ENABLE_REDIS_INTEGRATION ? describe : describe.skip;

const OTHER_ORG_ID = "00000000-0000-4000-8000-0000000000ff";

describeRedis("a metric write clears what shows the metric (#437)", () => {
  beforeAll(async () => {
    await redisReady();
  });
  beforeEach(async () => {
    await redisClient.flushDb();
  });
  afterAll(async () => {
    await redisClient.flushDb();
  });

  /** One metric in `home` with settings and a log, and one entry in Redis per cached answer. */
  const seed = async () => {
    const user = await createUserRow();
    const colleague = await createUserRow();
    const home = await createMetricCategoryRow(user.id);
    const target = await createMetricCategoryRow(user.id);
    const unrelated = await createMetricCategoryRow(user.id);
    const metric = await createMetricRow({
      userId: user.id,
      categoryId: home.id,
    });
    // In the same category, so its detail shows the count that a write to `metric` changes.
    const other = await createMetricRow({
      userId: user.id,
      categoryId: home.id,
    });
    const settings = await createMetricSettingsRow({ metricId: metric.id });
    const log = await createMetricLogRow({ metricId: metric.id });

    const keysOf = (userId: string, org: string) => {
      const list = (feature: string) =>
        `cursor:${feature}:v4:${userId}:org:${org}:l:20:s:-createdAt:q:_`;
      return {
        metricList: list("metrics"),
        metricEntry: metricEntryKey(org, userId, metric.id, "category", 20),
        otherMetricEntry: metricEntryKey(org, userId, other.id, "category", 20),
        categoryList: list("metric-categories"),
        homeEntry: categoryEntryKey(org, userId, home.id),
        targetEntry: categoryEntryKey(org, userId, target.id),
        unrelatedEntry: categoryEntryKey(org, userId, unrelated.id),
        settingsList: list("metric-settings"),
        settingsEntry: metricSettingEntryKey(org, userId, settings.id),
        logList: list("metric-logs"),
        logEntry: `log:${org}:${userId}:${log.id}:m:${metric.id}`,
        otherLogEntry: `log:${org}:${userId}:${log.id}:m:${other.id}`,
        stats: `logStats:${org}:${userId}:m:${metric.id}:s:_:e:_`,
        allStats: `logStats:${org}:${userId}:m:all:s:_:e:_`,
        otherStats: `logStats:${org}:${userId}:m:${other.id}:s:_:e:_`,
        chart: `viz:${org}:${userId}:${metric.id}:P1D:abc`,
        otherChart: `viz:${org}:${userId}:${other.id}:P1D:abc`,
        dashboard: `vizdash:${org}:${userId}:P1D:abc`,
      };
    };
    const mine = keysOf(user.id, TEST_ORG_ID);
    const others = [
      ...Object.values(keysOf(colleague.id, TEST_ORG_ID)),
      ...Object.values(keysOf(user.id, OTHER_ORG_ID)),
    ];
    for (const key of [...Object.values(mine), ...others]) {
      await redisClient.set(key, "{}");
    }

    /** The names of the caller's entries that are gone. */
    const cleared = async () => {
      const gone: string[] = [];
      for (const [name, key] of Object.entries(mine)) {
        if (!(await redisClient.exists(key))) gone.push(name);
      }
      return gone;
    };
    const othersLeft = async () => {
      let left = 0;
      for (const key of others) left += await redisClient.exists(key);
      return left;
    };
    return { user, metric, home, target, cleared, others, othersLeft };
  };
  type Seed = Awaited<ReturnType<typeof seed>>;

  const { metric: feature } = buildWiredFeatures();
  const scope = ({ user, metric }: Seed) => ({
    userId: user.id,
    organizationId: TEST_ORG_ID,
    metricId: metric.id,
  });
  const create = ({ user }: Seed, categoryId: string | null) =>
    feature.createMetric.execute({
      userId: user.id,
      organizationId: TEST_ORG_ID,
      categoryId,
      name: "New",
      defaultUnit: "units",
      isPublic: false,
    });

  it.each<[string, (s: Seed) => Promise<unknown>, string[]]>([
    [
      "a create in a category",
      (s) => create(s, s.home.id),
      [
        "metricList",
        "metricEntry",
        "otherMetricEntry",
        "categoryList",
        "homeEntry",
        "settingsList",
      ],
    ],
    [
      "a create with no category",
      (s) => create(s, null),
      ["metricList", "settingsList"],
    ],
    [
      "a dummy batch",
      (s) =>
        feature.generateDummyMetrics.execute({
          userId: s.user.id,
          organizationId: TEST_ORG_ID,
          count: 2,
        }),
      ["metricList", "settingsList"],
    ],
    [
      "a rename",
      (s) =>
        feature.updateMetric.execute({ ...scope(s), data: { name: "Again" } }),
      ["metricList", "metricEntry"],
    ],
    [
      "a move to another category",
      (s) =>
        feature.updateMetric.execute({
          ...scope(s),
          data: { categoryId: s.target.id },
        }),
      [
        "metricList",
        "metricEntry",
        "otherMetricEntry",
        "categoryList",
        "homeEntry",
        "targetEntry",
      ],
    ],
    [
      "a move out of every category",
      (s) =>
        feature.updateMetric.execute({
          ...scope(s),
          data: { categoryId: null },
        }),
      [
        "metricList",
        "metricEntry",
        "otherMetricEntry",
        "categoryList",
        "homeEntry",
      ],
    ],
    [
      "an update that names the category it has",
      (s) =>
        feature.updateMetric.execute({
          ...scope(s),
          data: { categoryId: s.home.id },
        }),
      ["metricList", "metricEntry"],
    ],
    [
      "a change of unit",
      (s) =>
        feature.updateMetric.execute({
          ...scope(s),
          data: { defaultUnit: "kg" },
        }),
      ["metricList", "metricEntry", "chart", "dashboard"],
    ],
    [
      "a delete",
      (s) => feature.deleteMetric.execute(scope(s)),
      [
        "metricList",
        "metricEntry",
        "otherMetricEntry",
        "categoryList",
        "homeEntry",
        "settingsList",
        "settingsEntry",
        "logList",
        "logEntry",
        "stats",
        "allStats",
      ],
    ],
  ])(
    "%s clears what shows it, and nothing else",
    async (_label, write, expected) => {
      const s = await seed();

      await write(s);

      expect(await s.cleared()).toEqual(expected);
      expect(await s.othersLeft()).toBe(s.others.length);
    },
  );

  // Why a delete has no clear for the charts: a chart is answered only once the metric is
  // found, and the dashboard's key names the metrics it holds.
  it("answers no chart of a deleted metric, cached or not", async () => {
    const { user, metric } = await seed();
    const { analytics } = buildWiredFeatures();
    const chart = () =>
      analytics.getVisualization.execute({
        userId: user.id,
        organizationId: TEST_ORG_ID,
        metricId: metric.id,
        startISO: "2026-01-01T00:00:00.000Z",
        endISO: "2026-01-08T00:00:00.000Z",
        bucket: "1d",
        tz: "UTC",
      });
    const charts = () =>
      redisClient.keys(`viz:${TEST_ORG_ID}:${user.id}:${metric.id}:*`);
    const before = (await charts()).length;
    await chart();
    // The answer is cached in the background, after it is returned.
    for (let i = 0; i < 100 && (await charts()).length === before; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect((await charts()).length).toBe(before + 1);

    await feature.deleteMetric.execute({
      userId: user.id,
      organizationId: TEST_ORG_ID,
      metricId: metric.id,
    });

    expect(await models.Metric.findByPk(metric.id)).toBeNull();
    await expect(chart()).rejects.toThrow("Metric not found");
  });
});
