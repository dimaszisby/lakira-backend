import { isRedisReady } from "@/utils/redis-client.js";
import { deleteCacheByPattern } from "@/shared/cache/redis-cache.js";
import { CachePort } from "../../application/ports/CachePort.js";
import { cursorCacheNamespace } from "@/shared/cache/keys.js";
import {
  METRIC_CURSOR_FEATURE,
  allMetricEntriesPattern,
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
    await this.clear(userId, organizationId, {
      metricId: metricId ?? "-",
      entries: metricId && metricEntryPattern(organizationId, userId, metricId),
    });
  }

  /**
   * The user's lists and every metric's detail in the organization: what a category write
   * clears, since each of them shows its metric's category (#424 K45), and a metric write that
   * changes how many metrics a category holds, since a detail shows that too (#491).
   */
  async invalidateAllMetrics(
    userId: string,
    organizationId: string,
  ): Promise<void> {
    await this.clear(userId, organizationId, {
      metricId: "*",
      entries: allMetricEntriesPattern(organizationId, userId),
    });
  }

  private async clear(
    userId: string,
    organizationId: string,
    { metricId, entries }: { metricId: string; entries?: string },
  ): Promise<void> {
    if (!this.isEnabled()) return;
    // Started together: each walk steps through the whole keyspace (ADR-0087).
    // Neither throws: a failed clear is logged by the cache module (ADR-0123).
    const walks = await Promise.all([
      deleteCacheByPattern(
        `${METRIC_CURSOR_NAMESPACE_ALL}:${userId}:org:${organizationId}:*`,
      ),
      ...(entries ? [deleteCacheByPattern(entries)] : []),
    ]);
    if (walks.every(Boolean)) {
      logCacheInvalidation("metric-cache", {
        userId,
        organizationId,
        metricId,
      });
    }
  }
}
