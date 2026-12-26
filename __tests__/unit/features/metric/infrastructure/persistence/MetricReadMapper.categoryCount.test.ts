import { describe, it, expect } from "@jest/globals";
import { toExtendedMetricDomain } from "@/features/metric/infrastructure/persistence/mappers/MetricReadMapper.js";

/**
 * Issue #491. The category's count is a computed column of the join, so the joined row holds it
 * behind `get`, and as text: Postgres counts in bigint. Read as a property it is undefined, which
 * the mapper turned into 0.
 */
const metricIn = (category: object | null) =>
  toExtendedMetricDomain({
    id: "metric-1",
    userId: "user-1",
    name: "Steps",
    defaultUnit: "steps",
    isPublic: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    category,
  } as never);

const CATEGORY = {
  id: "category-1",
  userId: "user-1",
  name: "Health",
  color: "#E897A3",
  icon: "H",
};

describe("the category inside a metric's detail (#491)", () => {
  it("has the count a Sequelize row computed, as a number", () => {
    const row = {
      ...CATEGORY,
      get: (key: string) => (key === "metricCount" ? "3" : undefined),
    };

    expect(metricIn(row).category?.metricCount).toBe(3);
  });

  it("is null for a metric without one", () => {
    expect(metricIn(null).category).toBeNull();
  });
});
