import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import { AnalyticsVisualizationInvalidationAdapter } from "@/features/analytics/infrastructure/cache/VisualizationInvalidationAdapter.js";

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
  deleteCacheByPattern: jest.fn(async () => true),
}));

const { redisClient } = jest.requireMock("@/utils/redis-client.js") as {
  redisClient: { isReady: boolean };
};
const { deleteCacheByPattern } = jest.requireMock(
  "@/shared/cache/redis-cache.js",
) as {
  deleteCacheByPattern: jest.MockedFunction<
    (pattern: string) => Promise<boolean>
  >;
};

const adapter = new AnalyticsVisualizationInvalidationAdapter();

describe("AnalyticsVisualizationInvalidationAdapter", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    redisClient.isReady = true;
    deleteCacheByPattern.mockResolvedValue(true);
  });

  it("skips invalidation when redis is not open", async () => {
    redisClient.isReady = false;

    await adapter.invalidateByMetric("user-1", "org-1", "metric-9");

    expect(deleteCacheByPattern).not.toHaveBeenCalled();
  });

  // It walked with its own loop, deleting one key per round trip (#240).
  it("deletes the metric's charts and the user's dashboards", async () => {
    await adapter.invalidateByMetric("user-1", "org-1", "metric-9");

    expect(deleteCacheByPattern).toHaveBeenCalledTimes(2);
    expect(deleteCacheByPattern).toHaveBeenCalledWith(
      "viz:org-1:user-1:metric-9:*",
    );
    expect(deleteCacheByPattern).toHaveBeenCalledWith("vizdash:org-1:user-1:*");
  });

  it("starts both walks before either finishes", async () => {
    let finish: () => void = () => {};
    deleteCacheByPattern.mockReturnValue(
      new Promise<boolean>((resolve) => {
        finish = () => resolve(true);
      }),
    );

    const done = adapter.invalidateByMetric("user-1", "org-1", "metric-9");
    await Promise.resolve();

    expect(deleteCacheByPattern).toHaveBeenCalledTimes(2);
    finish();
    await done;
  });
});
