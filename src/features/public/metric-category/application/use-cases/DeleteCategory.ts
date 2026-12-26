import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";
import { CachePort } from "../ports/CachePort.js";
import type { MetricCacheInvalidationPort } from "../ports/MetricCacheInvalidationPort.js";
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

    await this.repo.delete(userId, organizationId, categoryId);

    await clearCategoryCaches(
      { cache: this.cache, metricCache: this.metricCache },
      { userId, organizationId, categoryId },
    );
  }
}
