import { MetricRepository } from "../../domain/repositories/MetricRepository.js";
import type { ClearMetricCaches } from "../clear-metric-caches.js";

type Input = {
  userId: string;
  organizationId: string;
  metricId: string;
};

export class DeleteMetric {
  constructor(
    private repo: MetricRepository,
    private caches: ClearMetricCaches,
  ) {}

  async execute({ userId, organizationId, metricId }: Input) {
    const metric = await this.repo.findOwnedById(
      userId,
      organizationId,
      metricId,
    );

    await this.repo.delete(organizationId, metric);

    // After the delete, never before it: a read between the two cached the metric again
    // (#437 J43).
    await this.caches.deleted({ userId, organizationId }, metric);

    return metric;
  }
}
