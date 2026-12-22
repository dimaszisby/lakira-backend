import { isRedisReady } from "@/utils/redis-client.js";
import {
  deleteCacheByPattern,
  deleteCacheKey,
} from "@/shared/cache/redis-cache.js";
import { CacheInvalidationPort } from "../../application/ports/CacheInvalidationPort.js";
import type { MetricCacheInvalidationPort } from "../../application/ports/MetricCacheInvalidationPort.js";
import { cursorCacheNamespace } from "@/shared/cache/keys.js";
import {
  METRIC_SETTINGS_CURSOR_FEATURE,
  metricSettingEntryKey,
} from "../../application/cache.constants.js";
import {
  logCacheInvalidation,
  logCacheInvalidationError,
} from "@/shared/cache/logging.js";

const METRIC_SETTINGS_CURSOR_NAMESPACE_ALL = cursorCacheNamespace(
  METRIC_SETTINGS_CURSOR_FEATURE,
  "*",
);

export class MetricSettingsCacheInvalidator implements CacheInvalidationPort {
  constructor(private readonly metricCache: MetricCacheInvalidationPort) {}

  async invalidate(
    userId: string,
    organizationId: string,
    metricId: string,
    settingsId?: string,
  ): Promise<void> {
    if (!isRedisReady()) return;
    try {
      // Started together, so a Redis that hangs costs one deadline, not three.
      const [, ...clears] = await Promise.all([
        // The metric list carries the goal type, and a metric's detail can
        // include its settings: both are the metric feature's, cleared through
        // its port (#314).
        this.metricCache.invalidateMetrics(userId, organizationId, metricId),
        // The list cache (kit list-cache-key-filters, D-05). This used to clear
        // `metricSettings:<org>:<user>:*`, a key format nothing writes, so the
        // list served pre-write pages for up to its 300 s TTL.
        deleteCacheByPattern(
          `${METRIC_SETTINGS_CURSOR_NAMESPACE_ALL}:${userId}:org:${organizationId}:*`,
        ),
        ...(settingsId
          ? [
              deleteCacheKey(
                metricSettingEntryKey(organizationId, userId, settingsId),
              ),
            ]
          : []),
      ]);
      // A clear that did not finish was logged by the cache module (ADR-0123).
      if (!clears.every(Boolean)) return;

      logCacheInvalidation("metric-settings-cache", {
        userId,
        organizationId,
        metricId,
        settingsId: settingsId ?? "-",
      });
    } catch (error) {
      // Only a port that breaks its never-throws contract lands here; kept as
      // the net under a committed write.
      logCacheInvalidationError("metric-settings-cache", error, {
        userId,
        organizationId,
        metricId,
        settingsId: settingsId ?? "-",
      });
      // Not rethrown: the write this follows has committed (#434 J62, ADR-0123).
    }
  }
}
