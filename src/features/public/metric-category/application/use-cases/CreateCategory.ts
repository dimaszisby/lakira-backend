import { MetricCategoryName } from "../../domain/value-objects/MetricCategoryName.js";
import { ConflictError } from "@/shared/domain/errors/DomainError.js";
import { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";
import { CachePort } from "../ports/CachePort.js";
import { categoryListPattern } from "../cache.constants.js";

type Input = {
  userId: string;
  organizationId: string;
  name: string;
  color?: string;
  icon?: string;
};

export class CreateCategory {
  constructor(
    private repo: MetricCategoryRepository,
    private cache: CachePort,
  ) {}

  async execute({ userId, organizationId, name: raw, color, icon }: Input) {
    // The domain's rule, not the request schema's alone: trimmed, 1 to 64 code
    // points. The duplicate check and the write see the name as stored (#388).
    const name = MetricCategoryName.create(raw).toString();
    if (await this.repo.existsByName(userId, organizationId, name)) {
      throw new ConflictError("Category already exists");
    }
    const category = await this.repo.create(userId, organizationId, {
      name,
      color,
      icon,
    });
    if (this.cache.isEnabled()) {
      await this.cache.delByPattern(
        categoryListPattern(userId, organizationId),
      ); // invalidate lists
    }
    return category;
  }
}
