import { isRedisReady } from "@/utils/redis-client.js";
import { deleteCacheByPattern } from "@/shared/cache/redis-cache.js";
import { CachePort } from "../../application/ports/CachePort.js";
import type { VisualizationInvalidationPort } from "@/shared/application/ports/VisualizationInvalidationPort.js";
import type { MetricCacheInvalidationPort } from "../../application/ports/MetricCacheInvalidationPort.js";
import {
  metricLogEntryKey,
  metricLogListPattern,
  metricLogStatsPatterns,
} from "../../application/cache.constants.js";
import {
  logCacheInvalidation,
  logCacheInvalidationError,
} from "@/shared/cache/logging.js";

export class MetricLogCacheRedis implements CachePort {
  constructor(
    private visualizationInvalidation: VisualizationInvalidationPort,
    private metricCache: MetricCacheInvalidationPort,
  ) {}

  isEnabled(): boolean {
    return isRedisReady();
  }

  async invalidate(
    userId: string,
    organizationId: string,
    metricId: string,
    logId?: string,
  ): Promise<void> {
    if (!this.isEnabled()) return;

    try {
      const patterns = [
        metricLogListPattern(userId, organizationId),
        ...metricLogStatsPatterns(organizationId, userId, metricId),
      ];
      if (logId) {
        // Every metric's entry for the log.
        patterns.push(metricLogEntryKey(organizationId, userId, logId, "*"));
      }

      // Each walk steps through the whole keyspace, so they start together
      // rather than one after another (#240, ADR-0087).
      const [walks] = await Promise.all([
        Promise.all(patterns.map((pattern) => deleteCacheByPattern(pattern))),
        this.visualizationInvalidation.invalidateByMetric(
          userId,
          organizationId,
          metricId,
        ),
        // The metric's list pages and its own entry carry its logs and their
        // count (#251).
        this.metricCache.invalidateMetrics(userId, organizationId, metricId),
      ]);
      // A walk that did not finish was logged by the cache module (ADR-0123).
      if (!walks.every(Boolean)) return;

      logCacheInvalidation("metric-log-cache", {
        userId,
        organizationId,
        metricId,
        logId: logId ?? "-",
      });
    } catch (error) {
      // Only a port that breaks its never-throws contract lands here; kept as
      // the net under a committed write.
      logCacheInvalidationError("metric-log-cache", error, {
        userId,
        organizationId,
        metricId,
        logId: logId ?? "-",
      });
      // Not rethrown: the write this follows has committed, and a 500 would
      // invite a retry that writes a second row (#434 J62, ADR-0123).
    }
  }
}
