export interface CachePort {
  isEnabled(): boolean;
  /**
   * Never rejects: callers await it after their write has committed, where a
   * throw would answer 500 to work that succeeded (#434 J62, ADR-0123). A clear
   * that fails is logged and leaves entries until their TTL.
   */
  invalidateMetrics(
    userId: string,
    organizationId: string,
    metricId?: string,
  ): Promise<void>;
  /** The lists, and every metric's detail. Never rejects either. */
  invalidateAllMetrics(userId: string, organizationId: string): Promise<void>;
}
