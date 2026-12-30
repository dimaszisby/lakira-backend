import { jest } from "@jest/globals";
import { UpdateMetric } from "@/features/metric/application/use-cases/UpdateMetric.js";
import { Metric } from "@/features/metric/domain/entities/Metric.js";
import type { MetricRepository } from "@/features/metric/domain/repositories/MetricRepository.js";
import type { ClearMetricCaches } from "@/features/metric/application/clear-metric-caches.js";
import { NotFoundError } from "@/shared/domain/errors/DomainError.js";

const TX = "tx";
const IDS = { userId: "user-1", organizationId: "org-1", metricId: "metric-1" };

const build = () => {
  const metric = Metric.fromPersistence({
    id: IDS.metricId,
    userId: IDS.userId,
    name: "Steps",
    defaultUnit: "steps",
    isPublic: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    categoryId: null,
  });
  const calls: string[] = [];
  const answers = { category: true, metric: true };
  const step = <T>(name: string, answer: () => T) =>
    jest.fn(async (...args: unknown[]) => {
      // A read through the pool would wait for a connection while this edit holds one.
      calls.push(args.includes(TX) ? name : `${name} outside the transaction`);
      return answer();
    });
  const repo = {
    lockCategory: step("lock category", () => answers.category),
    findOwnedByIdForUpdate: step("lock metric", () => {
      if (!answers.metric) throw new NotFoundError("Metric not found");
      return metric;
    }),
    originalMetricExists: step("original", () => true),
    existsByName: step("name", () => false),
    save: step("save", () => metric),
  };
  const caches = {
    updated: jest.fn(async () => {
      calls.push("clear");
    }),
  };
  const sut = new UpdateMetric(
    repo as unknown as MetricRepository,
    caches as unknown as ClearMetricCaches,
    {
      runInTransaction: async (work) => {
        const result = await work(TX);
        calls.push("commit");
        return result;
      },
    },
  );
  return { sut, calls, answers };
};

// ADR-0157, ADR-0158.
describe("UpdateMetric", () => {
  it("locks the category, then the metric, and clears after the commit", async () => {
    const { sut, calls } = build();

    await sut.execute({
      ...IDS,
      data: { categoryId: "cat-1", originalMetricId: "orig-1", name: "Runs" },
    });

    expect(calls).toEqual([
      "lock category",
      "lock metric",
      "original",
      "name",
      "save",
      "commit",
      "clear",
    ]);
  });

  it("locks no category for an update that names none", async () => {
    const { sut, calls } = build();

    await sut.execute({ ...IDS, data: { categoryId: null } });

    expect(calls).toEqual(["lock metric", "save", "commit", "clear"]);
  });

  it("answers for the metric first when both are missing, and writes nothing", async () => {
    const { sut, calls, answers } = build();
    answers.category = false;
    const update = () =>
      sut.execute({ ...IDS, data: { categoryId: "cat-1", name: "Runs" } });

    await expect(update()).rejects.toThrow("Category not found");
    answers.metric = false;
    await expect(update()).rejects.toThrow("Metric not found");

    expect(calls).not.toContain("save");
    expect(calls).not.toContain("clear");
  });
});
