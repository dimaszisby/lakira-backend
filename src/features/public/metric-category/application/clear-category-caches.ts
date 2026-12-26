import type { CachePort } from "./ports/CachePort.js";
import type { MetricCacheInvalidationPort } from "./ports/MetricCacheInvalidationPort.js";
import { categoryEntryKey, categoryListPattern } from "./cache.constants.js";

/**
 * Everything cached that shows a category, once a write to it has committed: its lists, its
 * own entry and, since #424 K45, the metrics that carry it. Started together, so a Redis that
 * hangs costs one deadline, not three (ADR-0123).
 */
export const clearCategoryCaches = async (
  {
    cache,
    metricCache,
  }: { cache: CachePort; metricCache: MetricCacheInvalidationPort },
  {
    userId,
    organizationId,
    categoryId,
  }: { userId: string; organizationId: string; categoryId: string },
): Promise<void> => {
  if (!cache.isEnabled()) return;
  await Promise.all([
    cache.delByPattern(categoryListPattern(userId, organizationId)),
    // The key its GET writes; this once left out the organization, so nothing
    // matched (api-tooling-residuals D-03, register row B-90).
    cache.delete(categoryEntryKey(organizationId, userId, categoryId)),
    metricCache.invalidateAllMetrics(userId, organizationId),
  ]);
};
