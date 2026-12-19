import { jest } from "@jest/globals";
import { MetricSettingsCacheInvalidator } from "@/features/metric-settings/infrastructure/providers/MetricSettingsCacheInvalidator.js";
import * as redis from "@/utils/redis-client.js";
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
      .spyOn(redis, "invalidateCache")
      .mockResolvedValue();

    await sut.invalidate("user-1", "org-1", "metric-1", "settings-1");
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(metric.invalidateMetrics).not.toHaveBeenCalled();
  });

  it("invalidates all relevant keys and logs result", async () => {
    const metric = metricCache();
    const sut = new MetricSettingsCacheInvalidator(metric);
    const keySpy = jest.spyOn(redis, "invalidateCache").mockResolvedValue();
    const patternSpy = jest
      .spyOn(redis, "invalidateCacheByPattern")
      .mockResolvedValue();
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
});
