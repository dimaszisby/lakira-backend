import { isRedisReady } from "@/utils/redis-client.js";
import { deleteCacheByPattern } from "@/shared/cache/redis-cache.js";
import { CachePort } from "../../application/ports/CachePort.js";
import { cursorCacheNamespace } from "@/shared/cache/keys.js";
import {
  METRIC_CURSOR_FEATURE,
  metricEntryPattern,
} from "../../application/cache.constants.js";
import { logCacheInvalidation } from "@/shared/cache/logging.js";

const METRIC_CURSOR_NAMESPACE_ALL = cursorCacheNamespace(
  METRIC_CURSOR_FEATURE,
  "*",
);

export class MetricCacheRedis implements CachePort {
  isEnabled(): boolean {
    return isRedisReady();
  }

  async invalidateMetrics(
    userId: string,
    organizationId: string,
    metricId?: string,
  ): Promise<void> {
    if (!this.isEnabled()) return;
    // Started together: each walk steps through the whole keyspace (ADR-0087).
    // Neither throws: a failed clear is logged by the cache module (ADR-0123).
    const walks = await Promise.all([
      deleteCacheByPattern(
        `${METRIC_CURSOR_NAMESPACE_ALL}:${userId}:org:${organizationId}:*`,
      ),
      ...(metricId
        ? [
            deleteCacheByPattern(
              metricEntryPattern(organizationId, userId, metricId),
            ),
          ]
        : []),
    ]);
    if (walks.every(Boolean)) {
      logCacheInvalidation("metric-cache", {
        userId,
        organizationId,
        metricId: metricId ?? "-",
      });
    }
  }
}
