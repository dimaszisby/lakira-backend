import { env } from "@/config/envManager.js";
import { redisClient } from "@/utils/redis-client.js";
import { redisReady } from "../../helpers/redis-ready.js";
import { buildWiredFeatures } from "@/composition/features.js";
import { metricEntryKey } from "@/features/metric/application/cache.constants.js";
import {
  TEST_ORG_ID,
  createMetricCategoryRow,
  createMetricRow,
  createMetricSettingsRow,
  createUserRow,
} from "../../helpers/db-fixtures.js";

/**
 * #424 K45. A metric's list item and its detail carry the name, icon and color of the metric's
 * category, but a category write cleared only the category caches, so the metrics showed the old
 * ones for up to 60 s. `cacheMiddleware` is off under NODE_ENV=test, so this drives the wired use
 * cases against a live Redis when the run opts in, as the settings suite does (#314). Built
 * through buildWiredFeatures, so it also proves the composition hands the port in.
 */
const describeRedis = env.ENABLE_REDIS_INTEGRATION ? describe : describe.skip;

const OTHER_ORG_ID = "00000000-0000-4000-8000-0000000000ff";

const listPage = (userId: string, organizationId: string) =>
  `cursor:metrics:v4:${userId}:org:${organizationId}:l:20:s:-createdAt:q:_:fn:_:fc:_:after:_:it:0`;

describeRedis("a category write clears what shows the category (#424)", () => {
  beforeAll(async () => {
    await redisReady();
  });
  beforeEach(async () => {
    await redisClient.flushDb();
  });
  afterAll(async () => {
    await redisClient.flushDb();
  });

  const seed = async () => {
    const user = await createUserRow();
    const other = await createUserRow();
    const category = await createMetricCategoryRow(user.id);
    const metric = await createMetricRow({
      userId: user.id,
      categoryId: category.id,
    });
    const detail = (userId: string, organizationId: string) =>
      metricEntryKey(organizationId, userId, metric.id, "category", 20);
    const keysOf = (userId: string, organizationId: string) => [
      listPage(userId, organizationId),
      detail(userId, organizationId),
    ];
    const cleared = keysOf(user.id, TEST_ORG_ID);
    const kept = [
      ...keysOf(other.id, TEST_ORG_ID),
      ...keysOf(user.id, OTHER_ORG_ID),
      // One metric's own chart shows no category.
      `viz:${TEST_ORG_ID}:${user.id}:${metric.id}:day:2026-01-01:2026-02-01:UTC`,
    ];
    for (const key of [...cleared, ...kept]) await redisClient.set(key, "{}");
    const remaining = async (keys: string[]) => {
      const found: string[] = [];
      for (const key of keys) {
        if (await redisClient.exists(key)) found.push(key);
      }
      return found;
    };
    return { user, category, metric, cleared, kept, remaining };
  };

  it.each([
    [
      "an update",
      (userId: string, categoryId: string) =>
        buildWiredFeatures().metricCategory.updateCategory.execute({
          userId,
          organizationId: TEST_ORG_ID,
          categoryId,
          color: "#000000",
        }),
    ],
    [
      "a delete",
      (userId: string, categoryId: string) =>
        buildWiredFeatures().metricCategory.deleteCategory.execute({
          userId,
          organizationId: TEST_ORG_ID,
          categoryId,
        }),
    ],
  ])(
    "%s deletes the user's metric lists and details in that organization, and nothing else",
    async (_label, write) => {
      const { user, category, cleared, kept, remaining } = await seed();

      await write(user.id, category.id);

      expect(await remaining(cleared)).toEqual([]);
      expect(await remaining(kept)).toEqual(kept);
    },
  );

  // Why a category write has no clear for the dashboard, which is cached too: its key carries
  // when each metric's category was last written, so an old entry is never read again.
  it("leaves the dashboard to its key, which follows the category", async () => {
    const { user, category, metric } = await seed();
    await createMetricSettingsRow({ metricId: metric.id });
    const { analytics, metricCategory } = buildWiredFeatures();
    const shown = async () => {
      const { items } = await analytics.getDashboardVisualization.execute({
        userId: user.id,
        organizationId: TEST_ORG_ID,
        startISO: "2026-01-01T00:00:00.000Z",
        endISO: "2026-01-08T00:00:00.000Z",
        bucket: "1d",
        tz: "UTC",
      });
      return items.map((item) => item.category_name);
    };
    const cachedDashboards = async () =>
      (await redisClient.keys(`vizdash:${TEST_ORG_ID}:${user.id}:*`)).length;

    expect(await shown()).toEqual([category.name]);
    // The answer is cached in the background, after it is returned.
    for (let i = 0; i < 100 && (await cachedDashboards()) === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(await cachedDashboards()).toBe(1);

    await metricCategory.updateCategory.execute({
      userId: user.id,
      organizationId: TEST_ORG_ID,
      categoryId: category.id,
      name: "Renamed",
    });

    expect(await cachedDashboards()).toBe(1);
    expect(await shown()).toEqual(["Renamed"]);
  });
});
