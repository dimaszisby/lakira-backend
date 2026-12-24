/**
 * Clears the metric feature's caches, its lists and every metric's detail (#424 K45). Both
 * carry the category's name, icon and color, so a category write that left them cached showed
 * the old ones until the TTL. The metric feature's `MetricCacheRedis` satisfies it, wired in
 * `src/composition/` (ADR-0023).
 *
 * The analytics dashboard shows them too and needs no clear: its cache key carries when each
 * metric's category was last written.
 */
export interface MetricCacheInvalidationPort {
  /** Never rejects: it is awaited after the write has committed (ADR-0123). */
  invalidateAllMetrics(userId: string, organizationId: string): Promise<void>;
}
