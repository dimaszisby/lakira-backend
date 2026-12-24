import { MetricCategoryName } from "../../domain/value-objects/MetricCategoryName.js";
import {
  ConflictError,
  NotFoundError,
} from "@/shared/domain/errors/DomainError.js";
import { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";
import { CachePort } from "../ports/CachePort.js";
import type { MetricCacheInvalidationPort } from "../ports/MetricCacheInvalidationPort.js";
import { clearCategoryCaches } from "../clear-category-caches.js";

type Input = {
  userId: string;
  organizationId: string;
  categoryId: string;
  name?: string;
  color?: string;
  icon?: string;
};

export class UpdateCategory {
  constructor(
    private repo: MetricCategoryRepository,
    private cache: CachePort,
    private metricCache: MetricCacheInvalidationPort,
  ) {}

  async execute({
    userId,
    organizationId,
    categoryId,
    name: raw,
    color,
    icon,
  }: Input) {
    // As on create (#388): checked before anything is read, and trimmed.
    const name =
      raw === undefined ? undefined : MetricCategoryName.create(raw).toString();
    const current = await this.repo.findById(
      userId,
      organizationId,
      categoryId,
    );
    if (!current) {
      throw new NotFoundError("Metric Category not found");
    }

    // Names compare case-insensitively (ADR-0106): a rename that changes only
    // the case is the category's own name, not another's.
    if (name && name.toLowerCase() !== current.name.toLowerCase()) {
      const exists = await this.repo.existsByName(userId, organizationId, name);
      if (exists) {
        throw new ConflictError("Metric Category name already exists");
      }
    }

    const updated = await this.repo.update(userId, organizationId, categoryId, {
      name,
      color,
      icon,
    });

    await clearCategoryCaches(
      { cache: this.cache, metricCache: this.metricCache },
      { userId, organizationId, categoryId },
    );

    return updated;
  }
}
