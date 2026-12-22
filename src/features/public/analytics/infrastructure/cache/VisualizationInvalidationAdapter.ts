import type { VisualizationInvalidationPort } from "@/shared/application/ports/VisualizationInvalidationPort.js";
import { isRedisReady } from "@/utils/redis-client.js";
import { deleteCacheByPattern } from "@/shared/cache/redis-cache.js";

export class AnalyticsVisualizationInvalidationAdapter implements VisualizationInvalidationPort {
  async invalidateByMetric(
    userId: string,
    organizationId: string,
    metricId: string,
  ): Promise<void> {
    if (!isRedisReady()) return;

    // The shared walk deletes a page of keys per round trip; this adapter's own
    // loop deleted one key per round trip, and ran its walks one after another
    // (#240, ADR-0087).
    await Promise.all([
      deleteCacheByPattern(`viz:${organizationId}:${userId}:${metricId}:*`),
      deleteCacheByPattern(`vizdash:${organizationId}:${userId}:*`),
    ]);
  }
}
