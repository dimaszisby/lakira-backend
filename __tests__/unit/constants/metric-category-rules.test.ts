import {
  zMetricCategoryColor,
  zMetricCategoryIcon,
  zMetricCategoryName,
} from "@/constants/zod/zod-rules.js";
import { METRIC_CATEGORY_NAME_RULE } from "@/shared/constants/metric-constraints.js";
import { MetricCategoryName } from "@/features/public/metric-category/domain/value-objects/MetricCategoryName.js";

// #388 (Q40), ADR-0110: the request and the entity hold a category's name to
// one rule, and color and icon to their columns.
describe("category field rules", () => {
  const { max } = METRIC_CATEGORY_NAME_RULE;

  it("trims a name before it is checked and passed on", () => {
    expect(zMetricCategoryName.parse("  Health  ")).toBe("Health");
  });

  it.each([
    ["empty", ""],
    ["only whitespace", "   "],
    ["one over the limit", "a".repeat(max + 1)],
    ["a control character", "Health\u0007"],
    ["an unpaired surrogate", "Health\uD800"],
  ])("refuses a name that is %s", (_label, value) => {
    expect(zMetricCategoryName.safeParse(value).success).toBe(false);
  });

  it("counts code points, so an emoji at the limit is one character", () => {
    const value = `${"a".repeat(max - 1)}💪`;
    expect(value.length).toBe(max + 1);
    expect(zMetricCategoryName.parse(value)).toBe(value);
  });

  it("matches MetricCategoryName at the limit and one over it", () => {
    const atLimit = `${"a".repeat(max - 1)}💪`;
    expect(MetricCategoryName.create(atLimit).toString()).toBe(atLimit);
    expect(() => MetricCategoryName.create("a".repeat(max + 1))).toThrow(
      "too long",
    );
  });

  it.each([
    ["color", zMetricCategoryColor],
    ["icon", zMetricCategoryIcon],
  ])("bounds a %s at its column, 255", (_label, rule) => {
    expect(rule.safeParse("a".repeat(255)).success).toBe(true);
    expect(rule.safeParse("a".repeat(256)).success).toBe(false);
  });

  it.each([
    ["color", zMetricCategoryColor],
    ["icon", zMetricCategoryIcon],
  ])("refuses a NUL byte in a %s", (_label, rule) => {
    expect(rule.safeParse("a\u0000b").success).toBe(false);
  });
});
