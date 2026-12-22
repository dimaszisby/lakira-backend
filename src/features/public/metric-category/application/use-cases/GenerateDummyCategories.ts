import { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";
import { CachePort } from "../ports/CachePort.js";
import { MetricCategory } from "../../domain/entities/MetricCategory.js";
import { MetricCategoryFactory } from "../../domain/services/MetricCategoryFactory.js";
import { categoryListPattern } from "../cache.constants.js";

type Input = {
  userId: string;
  organizationId: string;
  count: number;
};

export class GenerateDummyCategories {
  constructor(
    private repo: MetricCategoryRepository,
    private cache: CachePort,
    private factory: MetricCategoryFactory,
  ) {}

  async execute({
    userId,
    organizationId,
    count,
  }: Input): Promise<MetricCategory[]> {
    const created: MetricCategory[] = [];

    for (let i = 0; i < count; i++) {
      const aggregate = this.factory.generate({ userId });
      const category = await this.repo.create(userId, organizationId, {
        name: aggregate.name,
        color: aggregate.color,
        icon: aggregate.icon,
      });
      created.push(category);
    }

    if (this.cache.isEnabled()) {
      await this.cache.delByPattern(
        categoryListPattern(userId, organizationId),
      );
    }

    return created;
  }
}
