import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import { MetricRepository } from "../../domain/repositories/MetricRepository.js";
import type { ClearMetricCaches } from "../clear-metric-caches.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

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
    private transactions: TransactionPort,
  ) {}

  async execute({ userId, organizationId, metricId, data }: Input) {
    const { before, saved } = await this.transactions.runInTransaction((tx) =>
      this.update({ userId, organizationId, metricId, data }, tx),
    );

    await this.caches.updated({ userId, organizationId }, before, saved);

    return saved;
  }

  /** Everything here goes through `tx`: a read through the pool could wait for this very edit. */
  private async update(
    { userId, organizationId, metricId, data }: Input,
    tx: PersistenceTransaction,
  ) {
    // Before the metric's row: a category's delete locks the two in this order (ADR-0158).
    const categoryIsThere =
      data.categoryId == null ||
      (await this.repo.lockCategory(
        userId,
        organizationId,
        data.categoryId,
        tx,
      ));
    const metric = await this.repo.findOwnedByIdForUpdate(
      userId,
      organizationId,
      metricId,
      tx,
    );
    if (!categoryIsThere) throw new NotFoundError("Category not found");

    // An unchanged one is not looked up: a form sends every field back, and the original may
    // have been deleted since (ADR-0160).
    if (
      data.originalMetricId != null &&
      data.originalMetricId !== metric.originalMetricId
    ) {
      const exists = await this.repo.ownsMetric(
        userId,
        organizationId,
        data.originalMetricId,
        tx,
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
        tx,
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

    return {
      before: { id, categoryId, defaultUnit },
      saved: await this.repo.save(organizationId, metric, tx),
    };
  }
}
