import { METRIC_CATEGORY_NAME_RULE } from "@/shared/constants/metric-constraints.js";
import { getUnicodeLength } from "@/shared/utils/text-validation.js";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";

export class MetricCategoryName {
  private constructor(private readonly value: string) {}

  static create(raw: string) {
    const trimmed = raw.trim();
    if (getUnicodeLength(trimmed) < METRIC_CATEGORY_NAME_RULE.min) {
      throw new ValidationError("Category name is required");
    }
    if (getUnicodeLength(trimmed) > METRIC_CATEGORY_NAME_RULE.max) {
      throw new ValidationError("Category name is too long");
    }
    return new MetricCategoryName(trimmed);
  }

  toString() {
    return this.value;
  }
}
