import { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";
import { CachePort } from "../ports/CachePort.js";
import { MetricCategory } from "../../domain/entities/MetricCategory.js";
import { MetricCategoryFactory } from "../../domain/services/MetricCategoryFactory.js";
import { categoryListPattern } from "../cache.constants.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";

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
    private tx: TransactionPort,
  ) {}

  async execute({
    userId,
    organizationId,
    count,
  }: Input): Promise<MetricCategory[]> {
    // One transaction for the batch, as dummy metrics have: a name already taken answered
    // 409 and kept the categories before it (#391 Q48).
    const created = await this.tx.runInTransaction(async (t) => {
      const batch: MetricCategory[] = [];
      for (let i = 0; i < count; i++) {
        const { name, color, icon } = this.factory.generate({ userId });
        batch.push(
          await this.repo.create(
            userId,
            organizationId,
            { name, color, icon },
            t,
          ),
        );
      }
      return batch;
    });

    // After the commit, never inside the transaction (ADR-0123).
    if (this.cache.isEnabled()) {
      await this.cache.delByPattern(
        categoryListPattern(userId, organizationId),
      );
    }

    return created;
  }
}
