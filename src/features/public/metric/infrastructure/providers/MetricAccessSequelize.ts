import type { MetricAccessPort } from "../../application/ports/MetricAccessPort.js";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { models } from "@/infrastructure/db/models.js";

/**
 * The metric ownership rule, kept in the feature that owns metrics. It sat in
 * `src/utils/db-helper.ts` until #375 Z44, outside every feature, and so needed a
 * lint door of its own.
 *
 * An application port reaches this, so it speaks the application's errors
 * (application-errors D-03).
 */
export class MetricAccessSequelize implements MetricAccessPort {
  async ensureMetricOwnership(
    userId: string,
    organizationId: string,
    metricId: string,
  ): Promise<void> {
    if (!userId) {
      throw new UnauthorizedError("User not authenticated");
    }

    const metric = await models.Metric.findOne({
      where: { id: metricId, organizationId },
      attributes: ["id", "userId", "organizationId"],
    });

    if (!metric) {
      throw new NotFoundError("Metric not found");
    }

    if (metric.userId !== userId) {
      throw new ForbiddenError("Unauthorized access to metric");
    }
  }
}
