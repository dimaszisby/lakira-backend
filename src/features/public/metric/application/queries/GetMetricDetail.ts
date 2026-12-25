import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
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

    // Looked up by its owner, so another user's is not found either (ADR-0140).
    if (!metric) throw new NotFoundError("Metric not found");

    return metric;
  }
}

export type { IncludeKey };
