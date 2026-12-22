import { jest } from "@jest/globals";
import { MetricSettingsCacheInvalidator } from "@/features/metric-settings/infrastructure/providers/MetricSettingsCacheInvalidator.js";
import * as redis from "@/utils/redis-client.js";
import * as redisCache from "@/shared/cache/redis-cache.js";
import * as cacheLogging from "@/shared/cache/logging.js";

const setRedisReady = (value: boolean) => {
  Object.defineProperty(redis.redisClient, "isReady", {
    configurable: true,
    get: () => value,
  });
};

/** The metric feature's caches, through the port composition hands in (#314). */
const metricCache = () => ({
  invalidateMetrics: jest.fn(async (..._args: unknown[]) => undefined),
});

describe("MetricSettingsCacheInvalidator", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    setRedisReady(true);
  });

  it("returns early when redis is not ready", async () => {
    setRedisReady(false);
    const metric = metricCache();
    const sut = new MetricSettingsCacheInvalidator(metric);
    const invalidateSpy = jest
      .spyOn(redisCache, "deleteCacheKey")
      .mockResolvedValue(true);

    await sut.invalidate("user-1", "org-1", "metric-1", "settings-1");
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(metric.invalidateMetrics).not.toHaveBeenCalled();
  });

  it("invalidates all relevant keys and logs result", async () => {
    const metric = metricCache();
    const sut = new MetricSettingsCacheInvalidator(metric);
    const keySpy = jest
      .spyOn(redisCache, "deleteCacheKey")
      .mockResolvedValue(true);
    const patternSpy = jest
      .spyOn(redisCache, "deleteCacheByPattern")
      .mockResolvedValue(true);
    const logSpy = jest
      .spyOn(cacheLogging, "logCacheInvalidation")
      .mockImplementation(() => undefined);
    const logErrorSpy = jest
      .spyOn(cacheLogging, "logCacheInvalidationError")
      .mockImplementation(() => undefined);

    await sut.invalidate("user-1", "org-1", "metric-1", "settings-1");

    // Kit list-cache-key-filters, D-05. This used to assert a
    // `metricSettings:org-1:user-1:*` pattern, a key format nothing writes; the
    // list cache lives under the cursor namespace and was never cleared.
    expect(patternSpy).toHaveBeenCalledTimes(1);
    expect(patternSpy).toHaveBeenCalledWith(
      "cursor:metric-settings:v*:user-1:org:org-1:*",
    );
    expect(keySpy).toHaveBeenCalledTimes(1);
    expect(keySpy).toHaveBeenCalledWith(
      "metricSetting:org-1:user-1:settings-1",
    );
    expect(logSpy).toHaveBeenCalledWith("metric-settings-cache", {
      userId: "user-1",
      organizationId: "org-1",
      metricId: "metric-1",
      settingsId: "settings-1",
    });
    expect(logErrorSpy).not.toHaveBeenCalled();
    // #314: the metric list carries the goal type, and a detail can include the settings.
    expect(metric.invalidateMetrics).toHaveBeenCalledWith(
      "user-1",
      "org-1",
      "metric-1",
    );
  });

  // #434 J62: the write this follows has committed; a failed clear is logged
  // and never turned into a 500.
  it("logs and does not rethrow when a clear throws", async () => {
    const metric = metricCache();
    const err = new Error("boom");
    metric.invalidateMetrics.mockRejectedValueOnce(err);
    const sut = new MetricSettingsCacheInvalidator(metric);
    const logErrorSpy = jest
      .spyOn(cacheLogging, "logCacheInvalidationError")
      .mockImplementation(() => undefined);

    await expect(
      sut.invalidate("user-1", "org-1", "metric-1"),
    ).resolves.toBeUndefined();
    expect(logErrorSpy).toHaveBeenCalledWith(
      "metric-settings-cache",
      err,
      expect.objectContaining({ metricId: "metric-1" }),
    );
  });

  it("logs no invalidation when a clear does not finish", async () => {
    const metric = metricCache();
    const sut = new MetricSettingsCacheInvalidator(metric);
    jest.spyOn(redisCache, "deleteCacheKey").mockResolvedValue(true);
    jest.spyOn(redisCache, "deleteCacheByPattern").mockResolvedValue(false);
    const logSpy = jest
      .spyOn(cacheLogging, "logCacheInvalidation")
      .mockImplementation(() => undefined);

    await sut.invalidate("user-1", "org-1", "metric-1", "settings-1");

    expect(logSpy).not.toHaveBeenCalled();
  });

  // #433 review: awaited one after another, a Redis that hangs cost a
  // settings write three deadlines.
  it("starts every clear before any finishes", async () => {
    let finish: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const metric = {
      invalidateMetrics: jest.fn((..._args: unknown[]) => pending),
    };
    const sut = new MetricSettingsCacheInvalidator(metric);
    const keySpy = jest
      .spyOn(redisCache, "deleteCacheKey")
      .mockResolvedValue(true);
    const patternSpy = jest
      .spyOn(redisCache, "deleteCacheByPattern")
      .mockResolvedValue(true);

    const done = sut.invalidate("user-1", "org-1", "metric-1", "settings-1");
    await Promise.resolve();

    expect(metric.invalidateMetrics).toHaveBeenCalled();
    expect(patternSpy).toHaveBeenCalled();
    expect(keySpy).toHaveBeenCalled();
    finish();
    await done;
  });
});
