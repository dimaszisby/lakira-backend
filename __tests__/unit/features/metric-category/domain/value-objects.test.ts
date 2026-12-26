import { describe, it, expect } from "@jest/globals";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";
import { MetricCategoryColor } from "@/features/metric-category/domain/value-objects/MetricCategoryColor.js";
import { MetricCategoryIcon } from "@/features/metric-category/domain/value-objects/MetricCategoryIcon.js";
import { MetricCategoryName } from "@/features/metric-category/domain/value-objects/MetricCategoryName.js";

describe("metric-category value objects", () => {
  // #320 Y46: a plain Error was answered as a 500.
  it("refuses a bad name or color as a validation error", () => {
    expect(() => MetricCategoryName.create("   ")).toThrow(ValidationError);
    expect(() => MetricCategoryName.create("x".repeat(1000))).toThrow(
      ValidationError,
    );
    expect(() => MetricCategoryColor.create("")).toThrow(ValidationError);
  });

  // Both defaults once ended in ".js", an import rewrite that reached a string (#320, #424).
  it("gives a category with no color or icon the default", () => {
    expect(MetricCategoryColor.create().toString()).toBe("#E897A3");
    expect(MetricCategoryIcon.create().toString()).toBe("📁");
  });
});
