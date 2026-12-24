import { describe, beforeEach, it, expect, jest } from "@jest/globals";
import { MetricCacheRedis } from "@/features/metric/infrastructure/cache/MetricCacheRedis.js";

jest.mock("@/utils/redis-client.js", () => ({
  // The code asks the module, not the client: this reads the fake client here.
  isRedisReady: (): boolean =>
    (
      jest.requireMock("@/utils/redis-client.js") as {
        redisClient: { isReady: boolean };
      }
    ).redisClient.isReady,
  redisClient: {
    isReady: true,
  },
}));

jest.mock("@/shared/cache/redis-cache.js", () => ({
  deleteCacheByPattern: jest.fn(),
}));

const { redisClient } = jest.requireMock("@/utils/redis-client.js") as {
  redisClient: { isReady: boolean };
};
const { deleteCacheByPattern } = jest.requireMock(
  "@/shared/cache/redis-cache.js",
) as {
  deleteCacheByPattern: jest.MockedFunction<(key: string) => Promise<boolean>>;
};

jest.mock("@/shared/cache/logging.js", () => ({
  logCacheInvalidation: jest.fn(),
}));

const { logCacheInvalidation } = jest.requireMock(
  "@/shared/cache/logging.js",
) as {
  logCacheInvalidation: jest.Mock;
};

describe("MetricCacheRedis", () => {
  const cache = new MetricCacheRedis();

  beforeEach(() => {
    jest.clearAllMocks();
    redisClient.isReady = true;
    deleteCacheByPattern.mockResolvedValue(true);
  });

  it("reflects redis availability via isEnabled", () => {
    redisClient.isReady = true;
    expect(cache.isEnabled()).toBe(true);

    redisClient.isReady = false;
    expect(cache.isEnabled()).toBe(false);
  });

  it("skips invalidation when redis is disabled", async () => {
    redisClient.isReady = false;

    await cache.invalidateMetrics("user-1", "org-1", "metric-2");

    expect(deleteCacheByPattern).not.toHaveBeenCalled();
    expect(logCacheInvalidation).not.toHaveBeenCalled();
  });

  it("invalidates metric user scopes and logs context", async () => {
    await cache.invalidateMetrics("user-9", "org-9", "metric-5");

    expect(deleteCacheByPattern).toHaveBeenNthCalledWith(
      1,
      "cursor:metrics:v*:user-9:org:org-9:*",
    );
    expect(deleteCacheByPattern).toHaveBeenNthCalledWith(
      2,
      "metric:org-9:user-9:metric-5:*",
    );
    expect(logCacheInvalidation).toHaveBeenCalledWith("metric-cache", {
      userId: "user-9",
      organizationId: "org-9",
      metricId: "metric-5",
    });
  });

  it("starts both walks before either finishes (#240)", async () => {
    let finish: () => void = () => {};
    deleteCacheByPattern.mockReturnValue(
      new Promise<boolean>((resolve) => {
        finish = () => resolve(true);
      }),
    );

    const done = cache.invalidateMetrics("user-9", "org-9", "metric-5");
    await Promise.resolve();

    expect(deleteCacheByPattern).toHaveBeenCalledTimes(2);
    finish();
    await done;
  });

  // ADR-0123: the cache module logs a failed clear and never throws, so a
  // walk that did not finish is not logged as done here, and nothing rejects.
  it("resolves, and logs no invalidation, when a walk does not finish", async () => {
    deleteCacheByPattern.mockResolvedValueOnce(false);

    await expect(
      cache.invalidateMetrics("user-3", "org-3"),
    ).resolves.toBeUndefined();

    expect(logCacheInvalidation).not.toHaveBeenCalled();
  });

  // #424 K45: a category shows in every list page and every detail of its metrics.
  describe("invalidateAllMetrics", () => {
    it("clears the user's lists and every metric's entries, in one organization", async () => {
      await cache.invalidateAllMetrics("user-9", "org-9");

      expect(deleteCacheByPattern.mock.calls.map(([key]) => key)).toEqual([
        "cursor:metrics:v*:user-9:org:org-9:*",
        "metric:org-9:user-9:*",
      ]);
      expect(logCacheInvalidation).toHaveBeenCalledWith("metric-cache", {
        userId: "user-9",
        organizationId: "org-9",
        metricId: "*",
      });
    });

    it("does nothing while redis is not ready", async () => {
      redisClient.isReady = false;

      await cache.invalidateAllMetrics("user-9", "org-9");

      expect(deleteCacheByPattern).not.toHaveBeenCalled();
    });
  });
});
