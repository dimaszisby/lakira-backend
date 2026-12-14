import { describe, it, expect } from "@jest/globals";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";
import { MetricCategoryColor } from "@/features/metric-category/domain/value-objects/MetricCategoryColor.js";
import { MetricCategoryName } from "@/features/metric-category/domain/value-objects/MetricCategoryName.js";

describe("metric-category value objects", () => {
  // #320 Y46: a plain Error was answered as a 500.
  it("refuses a bad name or color as a validation error", () => {
    expect(() => MetricCategoryName.create("   ")).toThrow(ValidationError);
    expect(() => MetricCategoryName.create("x".repeat(1000))).toThrow(
      ValidationError,
    );
    expect(() => MetricCategoryColor.create("red")).toThrow(ValidationError);
  });

  // The default was "#E897A3.js", which its own hex check refused.
  it("gives a category with no color the default", () => {
    expect(MetricCategoryColor.create().toString()).toBe("#E897A3");
    expect(MetricCategoryColor.create("  ").toString()).toBe("#E897A3");
    expect(MetricCategoryColor.create("#123abc").toString()).toBe("#123abc");
  });
});
