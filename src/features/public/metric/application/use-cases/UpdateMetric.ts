import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import { MetricRepository } from "../../domain/repositories/MetricRepository.js";
import type { ClearMetricCaches } from "../clear-metric-caches.js";

import type { Metric } from "../../domain/entities/Metric.js";

/** The fields a metric can be updated with: what the entity's own `update` accepts. */
export type UpdateMetricData = Parameters<Metric["update"]>[0];

type Input = {
  userId: string;
  organizationId: string;
  metricId: string;
  data: UpdateMetricData;
};

export class UpdateMetric {
  constructor(
    private repo: MetricRepository,
    private caches: ClearMetricCaches,
  ) {}

  async execute({ userId, organizationId, metricId, data }: Input) {
    const metric = await this.repo.findOwnedById(
      userId,
      organizationId,
      metricId,
    );

    if (data.categoryId != null) {
      const exists = await this.repo.categoryExists(
        userId,
        organizationId,
        data.categoryId,
      );
      if (!exists) throw new NotFoundError("Category not found");
    }

    if (data.originalMetricId != null) {
      const exists = await this.repo.originalMetricExists(
        userId,
        data.originalMetricId,
      );
      if (!exists) throw new NotFoundError("Original metric not found");
    }

    // The database compares, and leaves this metric out: a change of case only is its own
    // name, and which names are that is Postgres's to say (ADR-0106, #437 J46).
    if (data.name !== undefined && data.name !== metric.name) {
      const exists = await this.repo.existsByName(
        userId,
        organizationId,
        data.name,
        metric.id,
      );
      if (exists) throw new ConflictError("Metric already exists");
    }

    const update: UpdateMetricData = {};
    if (data.name !== undefined) update.name = data.name;
    if (data.description !== undefined) {
      update.description = data.description ?? null;
    }
    if (data.defaultUnit !== undefined) update.defaultUnit = data.defaultUnit;
    if (data.categoryId !== undefined)
      update.categoryId = data.categoryId ?? null;
    if (data.originalMetricId !== undefined) {
      update.originalMetricId = data.originalMetricId ?? null;
    }
    if (data.isPublic !== undefined) update.isPublic = data.isPublic;

    if (!Object.keys(update).length) {
      throw new ValidationError("Update payload cannot be empty");
    }

    // Kept before the entity takes the new values: a move is told from the two.
    const { id, categoryId, defaultUnit } = metric;
    metric.update(update);

    const saved = await this.repo.save(organizationId, metric);

    await this.caches.updated(
      { userId, organizationId },
      { id, categoryId, defaultUnit },
      saved,
    );

    return saved;
  }
}
