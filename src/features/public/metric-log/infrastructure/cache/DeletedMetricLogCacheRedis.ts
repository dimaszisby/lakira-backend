import { deleteCacheByPattern } from "@/shared/cache/redis-cache.js";
import { logCacheInvalidation } from "@/shared/cache/logging.js";
import {
  metricLogEntryKey,
  metricLogListPattern,
  metricLogStatsPatterns,
} from "../../application/cache.constants.js";

/**
 * The log caches as the delete of a metric clears them (#437 J43): its logs are not found once
 * it is gone. A log write goes through `MetricLogCacheRedis`, which clears the metric's caches
 * and charts too.
 */
export class DeletedMetricLogCacheRedis {
  /** Never rejects: a failed clear is logged by the cache module (ADR-0123). */
  async invalidateLogsOfMetric(
    userId: string,
    organizationId: string,
    metricId: string,
  ): Promise<void> {
    const walks = await Promise.all(
      [
        metricLogListPattern(userId, organizationId),
        metricLogEntryKey(organizationId, userId, "*", metricId),
        ...metricLogStatsPatterns(organizationId, userId, metricId),
      ].map((pattern) => deleteCacheByPattern(pattern)),
    );
    if (walks.every(Boolean)) {
      logCacheInvalidation("metric-log-cache", {
        userId,
        organizationId,
        metricId,
      });
    }
  }
}
