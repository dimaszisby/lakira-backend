import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";
import { CachePort } from "../ports/CachePort.js";
import { categoryEntryKey, categoryListPattern } from "../cache.constants.js";

export class DeleteCategory {
  constructor(
    private repo: MetricCategoryRepository,
    private cache: CachePort,
  ) {}

  async execute(userId: string, organizationId: string, categoryId: string) {
    const category = await this.repo.findById(
      userId,
      organizationId,
      categoryId,
    );
    if (!category) {
      throw new NotFoundError("Metric Category not found");
    }

    await this.repo.delete(userId, organizationId, categoryId);

    if (this.cache.isEnabled()) {
      await this.cache.delByPattern(
        categoryListPattern(userId, organizationId),
      );
      // The key its GET writes; this once left out the organization, so nothing
      // matched (api-tooling-residuals D-03, register row B-90).
      await this.cache.delete(
        categoryEntryKey(organizationId, userId, categoryId),
      );
    }
  }
}
