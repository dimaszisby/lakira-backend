import {
  ForbiddenError,
  NotFoundError,
} from "@/shared/domain/errors/DomainError.js";
import type {
  IncludeKey,
  MetricDetailQuery,
  MetricReadRepository,
} from "../ports/MetricReadRepository.js";
import type { MetricDomainExtended } from "../../domain/metric.domain.js";

type Input = MetricDetailQuery;

export class GetMetricDetail {
  constructor(private repo: MetricReadRepository) {}

  async execute({
    userId,
    organizationId,
    metricId,
    includes = [],
    logsLimit = 20,
  }: Input): Promise<MetricDomainExtended> {
    const metric = await this.repo.findDetailedMetric({
      userId,
      organizationId,
      metricId,
      includes,
      logsLimit,
    });

    if (!metric) throw new NotFoundError("Metric not found");
    if (!metric.isPublic && metric.userId !== userId) {
      throw new ForbiddenError("Unauthorized");
    }

    return metric;
  }
}

export type { IncludeKey };
