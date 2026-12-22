/**
 * #433 and #434 (J60, J61, J62 of the dated run of 2026-12-19), ADR-0123. A
 * Redis that is up but unwell: connected and silent, or refusing writes. Before,
 * cached reads and the clears after a write waited on it with no limit, and a
 * failed store or clear answered 500, some after the write had committed.
 *
 * The real client is kept ready and its commands are made to hang or fail, as
 * the audit's `docker pause` and `MISCONF` did. `cacheMiddleware` is off under
 * NODE_ENV=test, so these reach the caches that are not: the category list,
 * the charts, and every clear after a write.
 */
import { env } from "@/config/envManager.js";
import { models } from "@/infrastructure/db/models.js";
import { redisClient } from "@/utils/redis-client.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
import { redisReady } from "../helpers/redis-ready.js";
import {
  api,
  authHeader,
  buildCategoryPayload,
  buildMetricLogPayload,
  buildMetricPayload,
  createMetric,
  createTestUser,
} from "../helpers/test-utils.js";

const describeRedis = env.ENABLE_REDIS_INTEGRATION ? describe : describe.skip;

/** The deadline is 500 ms a command; a request pays it at most a few times. */
const PROMPT_MS = 1_500;

const never = () => new Promise<never>(() => {});

const misconf = () =>
  Promise.reject(
    new Error(
      "MISCONF Redis is configured to save RDB snapshots, but it's currently unable to persist to disk.",
    ),
  );

/** Makes every command a cache sends hang, the client still ready. */
const hangRedis = () => {
  for (const command of ["get", "setEx", "del", "scan"] as const) {
    jest
      .spyOn(redisClient, command)
      .mockImplementation((() => never()) as never);
  }
};

/** Makes every write a cache sends fail; reads and SCAN still answer. */
const refuseWrites = () => {
  // Watched, not changed: a clear's SCAN still answers.
  jest.spyOn(redisClient, "scan");
  for (const command of ["setEx", "del"] as const) {
    jest
      .spyOn(redisClient, command)
      .mockImplementation((() => misconf()) as never);
  }
};

const timed = async <T>(work: () => Promise<T>) => {
  const started = Date.now();
  const result = await work();
  return { result, ms: Date.now() - started };
};

describeRedis("a Redis that is up but unwell (#433, #434)", () => {
  let token: string;
  let metricId: string;

  beforeAll(async () => {
    await redisReady();
  });

  beforeEach(async () => {
    await redisClient.flushDb();
    ({ token } = await createTestUser());
    ({
      metric: { id: metricId },
    } = await createMetric(token));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    // The stores started after an answer settle by the deadline.
    await drainBackgroundTasks();
    await redisClient.flushDb();
  });

  describe("connected but silent (#433 J60, J61)", () => {
    beforeEach(() => {
      hangRedis();
    });

    it.each([
      ["/api/v1/metric-categories", {}],
      ["/api/v1/analytics/dashboard", { last: "7d" }],
      ["/api/v1/analytics/metrics/:metric", { last: "7d" }],
    ])("answers GET %s from the database", async (path, query) => {
      const { result: res, ms } = await timed(() =>
        api
          .get(path.replace(":metric", metricId))
          .set("Authorization", authHeader(token))
          .query(query),
      );

      expect(res.status).toBe(200);
      expect(ms).toBeLessThan(PROMPT_MS);
      // The cache was asked, and did not answer: not a pass by its being off.
      expect(redisClient.get).toHaveBeenCalled();
    });

    it("answers a log write once it is written", async () => {
      const { result: res, ms } = await timed(() =>
        api
          .post("/api/v1/metric-logs")
          .set("Authorization", authHeader(token))
          .send(buildMetricLogPayload(metricId)),
      );

      expect(res.status).toBe(201);
      expect(ms).toBeLessThan(PROMPT_MS);
      expect(redisClient.scan).toHaveBeenCalled();
    });

    // J61: the clear ran inside the transaction, so each create held a pooled
    // connection for as long as Redis hung, and five took the pool.
    it("answers metric creates, more of them than the pool holds", async () => {
      const creates = Array.from({ length: env.DB_POOL_MAX + 2 }, () =>
        api
          .post("/api/v1/metrics")
          .set("Authorization", authHeader(token))
          .send(buildMetricPayload()),
      );
      const { result, ms } = await timed(() => Promise.all(creates));

      expect(result.map((res) => res.status)).toEqual(creates.map(() => 201));
      expect(ms).toBeLessThan(PROMPT_MS * 2);
      expect(redisClient.scan).toHaveBeenCalled();
    });
  });

  describe("refusing writes (#434 J62)", () => {
    it.each([
      ["/api/v1/metric-categories", {}],
      ["/api/v1/analytics/dashboard", { last: "7d" }],
      ["/api/v1/analytics/metrics/:metric", { last: "7d" }],
    ])("answers GET %s, storing nothing", async (path, query) => {
      refuseWrites();

      const res = await api
        .get(path.replace(":metric", metricId))
        .set("Authorization", authHeader(token))
        .query(query);

      expect(res.status).toBe(200);
      // The answer was stored, and Redis refused it.
      await drainBackgroundTasks();
      expect(redisClient.setEx).toHaveBeenCalled();
    });

    it("answers a category write 201 once it is written", async () => {
      refuseWrites();

      const res = await api
        .post("/api/v1/metric-categories")
        .set("Authorization", authHeader(token))
        .send(buildCategoryPayload());

      expect(res.status).toBe(201);
      expect(redisClient.scan).toHaveBeenCalled();
    });

    // A 500 after the commit invited a retry, and a log sent without
    // `loggedAt` was written twice.
    it("answers a log write 201 once, writing one row", async () => {
      // The clear finds entries, and Redis refuses to delete them.
      jest.spyOn(redisClient, "scan").mockImplementation((async () => ({
        cursor: 0,
        keys: ["an-entry"],
      })) as never);
      refuseWrites();
      const { loggedAt: _omitted, ...payload } =
        buildMetricLogPayload(metricId);

      const res = await api
        .post("/api/v1/metric-logs")
        .set("Authorization", authHeader(token))
        .send(payload);

      expect(res.status).toBe(201);
      expect(await models.MetricLog.count({ where: { metricId } })).toBe(1);
      expect(redisClient.del).toHaveBeenCalled();
    });
  });
});
