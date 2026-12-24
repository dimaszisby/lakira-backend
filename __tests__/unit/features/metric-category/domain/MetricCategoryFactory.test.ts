import { MetricCategoryFactory } from "@/features/metric-category/domain/services/MetricCategoryFactory.js";

// #391 Q48: a number below 1000 left 7000 names, so a large batch nearly always held one
// twice, and the unique index refused it halfway.
describe("MetricCategoryFactory", () => {
  it("gives a full batch of categories a name each", () => {
    const factory = new MetricCategoryFactory();

    const names = Array.from({ length: 1000 }, () =>
      factory.generate({ userId: "user-1" }).name.toLowerCase(),
    );

    expect(new Set(names).size).toBe(names.length);
  });

  it("keeps a name it is given", () => {
    const category = new MetricCategoryFactory().generate({
      userId: "user-1",
      name: "Health",
    });

    expect(category.name).toBe("Health");
  });
});
