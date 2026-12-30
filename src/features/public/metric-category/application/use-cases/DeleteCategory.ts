import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";
import { CachePort } from "../ports/CachePort.js";
import type { MetricCacheInvalidationPort } from "../ports/MetricCacheInvalidationPort.js";
import type { CategoryMetricsPort } from "../ports/CategoryMetricsPort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { clearCategoryCaches } from "../clear-category-caches.js";

type Input = {
  userId: string;
  organizationId: string;
  categoryId: string;
};

export class DeleteCategory {
  constructor(
    private repo: MetricCategoryRepository,
    private cache: CachePort,
    private metricCache: MetricCacheInvalidationPort,
    private metrics: CategoryMetricsPort,
    private transactions: TransactionPort,
  ) {}

  async execute({ userId, organizationId, categoryId }: Input) {
    const category = await this.repo.findById(
      userId,
      organizationId,
      categoryId,
    );
    if (!category) {
      throw new NotFoundError("Metric Category not found");
    }

    // The category first: its row's lock holds off a metric that is being put into it, which
    // locks the two in the same order (ADR-0158).
    await this.transactions.runInTransaction(async (tx) => {
      await this.repo.delete(userId, organizationId, categoryId, tx);
      await this.metrics.leaveCategory(
        { userId, organizationId },
        categoryId,
        tx,
      );
    });

    await clearCategoryCaches(
      { cache: this.cache, metricCache: this.metricCache },
      { userId, organizationId, categoryId },
    );
  }
}
