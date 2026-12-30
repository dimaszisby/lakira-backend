import {
  ConflictError,
  NotFoundError,
} from "@/shared/domain/errors/DomainError.js";
import { Metric } from "../../domain/entities/Metric.js";
import {
  CreateMetricDTO,
  MetricRepository,
} from "../../domain/repositories/MetricRepository.js";
import type { ClearMetricCaches } from "../clear-metric-caches.js";
import { MetricSettingsPort } from "../ports/MetricSettingsPort.js";
import { TransactionPort } from "@/shared/application/ports/TransactionPort.js";

type Input = CreateMetricDTO;

export class CreateMetric {
  constructor(
    private repo: MetricRepository,
    private settings: MetricSettingsPort,
    private caches: ClearMetricCaches,
    private tx: TransactionPort,
  ) {}

  async execute(input: Input): Promise<Metric> {
    if (
      await this.repo.existsByName(
        input.userId,
        input.organizationId,
        input.name,
      )
    ) {
      throw new ConflictError("Metric already exists");
    }

    if (input.originalMetricId) {
      const exists = await this.repo.ownsMetric(
        input.userId,
        input.organizationId,
        input.originalMetricId,
      );
      if (!exists) throw new NotFoundError("Original metric not found");
    }

    const metric = await this.tx.runInTransaction(async (t) => {
      if (input.categoryId) {
        const exists = await this.repo.lockCategory(
          input.userId,
          input.organizationId,
          input.categoryId,
          t,
        );
        if (!exists) throw new NotFoundError("Category not found");
      }
      const created = await this.repo.create(input, t);
      await this.settings.createDefault(created.id, input.organizationId, t);
      return created;
    });

    // After commit, never inside the transaction: a Redis that hangs held a
    // pooled connection per create, and a reader between the clear and the
    // commit cached the list without the new metric (#433 J61, ADR-0123).
    await this.caches.created(
      { userId: metric.userId, organizationId: input.organizationId },
      [metric],
    );

    return metric;
  }
}
