import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";

type Input = {
  userId: string;
  organizationId: string;
  categoryId: string;
};

export class GetCategory {
  constructor(private repo: MetricCategoryRepository) {}

  async execute({ userId, organizationId, categoryId }: Input) {
    const category = await this.repo.findById(
      userId,
      organizationId,
      categoryId,
    );
    if (!category) {
      throw new NotFoundError("Metric Category not found");
    }
    return category;
  }
}
