import { deleteCacheByPattern } from "@/shared/cache/redis-cache.js";
import { logCacheInvalidation } from "@/shared/cache/logging.js";
import {
  allMetricSettingEntriesPattern,
  metricSettingsListPattern,
} from "../../application/cache.constants.js";

/**
 * The settings caches as a metric write clears them (#437 J43): a new metric comes with a
 * settings row, and a deleted one takes its row out of every answer. A settings write goes
 * through `MetricSettingsCacheInvalidator`, which clears the metric's caches too.
 *
 * Neither rejects: a failed clear is logged by the cache module (ADR-0123).
 */
export class MetricSettingsCacheRedis {
  async invalidateSettingsLists(
    userId: string,
    organizationId: string,
  ): Promise<void> {
    await this.clear(userId, organizationId, [
      metricSettingsListPattern(userId, organizationId),
    ]);
  }

  async invalidateAllSettings(
    userId: string,
    organizationId: string,
  ): Promise<void> {
    await this.clear(userId, organizationId, [
      metricSettingsListPattern(userId, organizationId),
      allMetricSettingEntriesPattern(organizationId, userId),
    ]);
  }

  private async clear(
    userId: string,
    organizationId: string,
    patterns: string[],
  ): Promise<void> {
    const walks = await Promise.all(
      patterns.map((pattern) => deleteCacheByPattern(pattern)),
    );
    if (walks.every(Boolean)) {
      logCacheInvalidation("metric-settings-cache", { userId, organizationId });
    }
  }
}
