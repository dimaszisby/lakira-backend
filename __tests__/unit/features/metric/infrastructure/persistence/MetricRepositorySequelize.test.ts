import { jest } from "@jest/globals";
import { MetricRepositorySequelize } from "@/features/metric/infrastructure/persistence/repositories/MetricRepositorySequelize.js";
import { models } from "@/infrastructure/db/models.js";
import { Op } from "sequelize";

const TEST_ORG_ID = "org-test-id";

const makeInstance = () => {
  const reload = jest.fn<(options?: any) => Promise<void>>();
  reload.mockResolvedValue(undefined);

  return {
    id: "metric-1",
    userId: "user-1",
    categoryId: "cat-1",
    originalMetricId: null,
    name: "Steps",
    description: "desc",
    defaultUnit: "steps",
    isPublic: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    reload,
  };
};

describe("MetricRepositorySequelize", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("checks existence by name", async () => {
    const countSpy = jest
      .spyOn(models.Metric, "count")
      .mockResolvedValue(1 as any);
    const repo = new MetricRepositorySequelize();

    const exists = await repo.existsByName("user-1", TEST_ORG_ID, "Steps");

    expect(exists).toBe(true);
    expect(countSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: "user-1",
          organizationId: TEST_ORG_ID,
          [Op.and]: expect.anything(),
        }),
      }),
    );
  });

  it("creates metric row and maps to domain", async () => {
    const instance = makeInstance();
    const createSpy = jest
      .spyOn(models.Metric, "create")
      .mockResolvedValue(instance as any);
    const repo = new MetricRepositorySequelize();
    const tx = Symbol("tx");

    const result = await repo.create(
      {
        userId: "user-1",
        organizationId: "org-1",
        categoryId: "cat-1",
        originalMetricId: null,
        name: "Steps",
        description: "desc",
        defaultUnit: "steps",
        isPublic: true,
      },
      tx as any,
    );

    expect(createSpy).toHaveBeenCalledWith(
      {
        userId: "user-1",
        organizationId: "org-1",
        categoryId: "cat-1",
        originalMetricId: null,
        name: "Steps",
        description: "desc",
        defaultUnit: "steps",
        isPublic: true,
      },
      { transaction: tx },
    );
    expect(instance.reload).toHaveBeenCalledWith({ transaction: tx });
    expect(result.name).toBe("Steps");
    expect(result.userId).toBe("user-1");
  });
});
