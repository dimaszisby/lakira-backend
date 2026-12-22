import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import type { ConsumeMessage } from "amqplib";
import { buildWiredMetricLogFeature } from "@/composition/metric-log.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { MetricAccessPort } from "@/features/metric-log/application/ports/MetricAccessPort.js";

/**
 * ADR-0056: the handler the worker runs comes from the same wiring as the HTTP
 * path, so a queued job clears the analytics caches too (audit R5). Redis is off
 * under NODE_ENV=test, so it is replaced here by an in-memory key set.
 */
const store = new Set<string>();

const globToRegExp = (pattern: string) =>
  new RegExp(
    `^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
  );

jest.mock("@/utils/redis-client.js", () => ({
  // The code asks the module, not the client: this reads the fake client here.
  isRedisReady: (): boolean =>
    (
      jest.requireMock("@/utils/redis-client.js") as {
        redisClient: { isReady: boolean };
      }
    ).redisClient.isReady,
  redisClient: { isReady: true },
}));

jest.mock("@/shared/cache/redis-cache.js", () => ({
  deleteCacheKey: jest.fn(async () => true),
  deleteCacheByPattern: async (pattern: string) => {
    const matcher = globToRegExp(pattern);
    for (const key of [...store]) {
      if (matcher.test(key)) store.delete(key);
    }
    return true;
  },
}));

// UUIDs, as GenerateDummyMetricLogs publishes them: the handler refuses anything else
// (queue-design-hardening D-03).
const USER = "00000000-0000-4000-8000-000000000002";
const ORG = "00000000-0000-4000-8000-000000000003";
const METRIC = "00000000-0000-4000-8000-000000000004";

const jobMessage = () =>
  ({
    content: Buffer.from(
      JSON.stringify({
        jobId: "00000000-0000-4000-8000-000000000001",
        userId: USER,
        organizationId: ORG,
        metricId: METRIC,
        count: 3,
      }),
    ),
    properties: { messageId: "message-1" },
  }) as unknown as ConsumeMessage;

const build = (outcome: "processed" | "duplicate" = "processed") => {
  const metricAccess = {
    ensureMetricOwnership: jest.fn(async () => undefined),
  } as unknown as MetricAccessPort;
  const idempotency: MessageIdempotencyPort = {
    release: jest.fn(async (_key) => {}),
    complete: jest.fn(async (_key) => {}),
    runOnce: jest.fn(async () => outcome),
  };
  return buildWiredMetricLogFeature({ metricAccess, idempotency });
};

describe("buildWiredMetricLogFeature", () => {
  beforeEach(() => {
    store.clear();
    store.add(`viz:${ORG}:${USER}:${METRIC}:line:7d`);
    store.add(`vizdash:${ORG}:${USER}:overview`);
    store.add(`viz:${ORG}:${USER}:other-metric:line:7d`);
    store.add(`viz:other-org:${USER}:${METRIC}:line:7d`);
    store.add(`cursor:metrics:v4:${USER}:org:${ORG}:l:20:s:-createdAt`);
    store.add(`metric:${ORG}:${USER}:${METRIC}:inc:logs:ll:20`);
    store.add(`metric:${ORG}:${USER}:other-metric:inc:logs:ll:20`);
  });

  it("the queue handler clears the analytics caches for the job's metric", async () => {
    const { dummyLogsHandler } = build();

    await dummyLogsHandler.handle(jobMessage(), {
      queue: "metric-log.generate-dummy",
    } as never);

    expect(store.has(`viz:${ORG}:${USER}:${METRIC}:line:7d`)).toBe(false);
    expect(store.has(`vizdash:${ORG}:${USER}:overview`)).toBe(false);
  });

  // Issue #251: the metric's list pages and its own entry carry its logs and
  // their count, and a log write left them for their 60 s.
  it("the queue handler clears the metric's list and entry too", async () => {
    const { dummyLogsHandler } = build();

    await dummyLogsHandler.handle(jobMessage(), {
      queue: "metric-log.generate-dummy",
    } as never);

    expect(
      store.has(`cursor:metrics:v4:${USER}:org:${ORG}:l:20:s:-createdAt`),
    ).toBe(false);
    expect(store.has(`metric:${ORG}:${USER}:${METRIC}:inc:logs:ll:20`)).toBe(
      false,
    );
    expect(store.has(`metric:${ORG}:${USER}:other-metric:inc:logs:ll:20`)).toBe(
      true,
    );
  });

  it("leaves other metrics' and other organizations' caches alone", async () => {
    const { dummyLogsHandler } = build();

    await dummyLogsHandler.handle(jobMessage(), {
      queue: "metric-log.generate-dummy",
    } as never);

    expect(store.has(`viz:${ORG}:${USER}:other-metric:line:7d`)).toBe(true);
    expect(store.has(`viz:other-org:${USER}:${METRIC}:line:7d`)).toBe(true);
  });

  // A delivery that committed and then failed to invalidate is retried, and the
  // retry is a duplicate. It must still clear the caches.
  it("clears the caches on a duplicate delivery too", async () => {
    const { dummyLogsHandler } = build("duplicate");

    await dummyLogsHandler.handle(jobMessage(), {
      queue: "metric-log.generate-dummy",
    } as never);

    expect(store.has(`viz:${ORG}:${USER}:${METRIC}:line:7d`)).toBe(false);
    expect(store.has(`vizdash:${ORG}:${USER}:overview`)).toBe(false);
  });
});
