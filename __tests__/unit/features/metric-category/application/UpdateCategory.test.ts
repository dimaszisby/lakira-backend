import { describe, it, expect, jest } from "@jest/globals";
import { UpdateCategory } from "@/features/metric-category/application/use-cases/UpdateCategory.js";
import { MetricCategory } from "@/features/metric-category/domain/entities/MetricCategory.js";
import {
  ConflictError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";

const USER_ID = "user-1";
const ORG_ID = "org-1";
const CATEGORY_ID = "category-1";

function build(exists: boolean) {
  const category = MetricCategory.fromPersistence({
    id: CATEGORY_ID,
    userId: USER_ID,
    name: "Planning",
    color: "#fff000",
    icon: "x",
    createdAt: new Date(),
    updatedAt: new Date(),
    metricCount: 0,
    deletedAt: null,
  });
  const repo = {
    findById: jest.fn(async () => category),
    existsByName: jest.fn(
      async (_userId: string, _organizationId: string, _name: string) => exists,
    ),
    update: jest.fn(
      async (
        _userId: string,
        _organizationId: string,
        _id: string,
        _patch: object,
      ) => category,
    ),
  };
  const cache = {
    isEnabled: () => false,
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
    delByPattern: jest.fn(async () => undefined),
  };
  const metricCache = { invalidateAllMetrics: jest.fn(async () => undefined) };
  const sut = new UpdateCategory(repo as any, cache as any, metricCache);
  return { sut, repo };
}

const update = (name: string) => ({
  userId: USER_ID,
  organizationId: ORG_ID,
  categoryId: CATEGORY_ID,
  name,
});

describe("UpdateCategory", () => {
  it("renames a category in case only without checking for a duplicate (ADR-0106)", async () => {
    const { sut, repo } = build(true);

    await sut.execute(update("planning"));

    expect(repo.existsByName).not.toHaveBeenCalled();
    expect(repo.update).toHaveBeenCalledWith(USER_ID, ORG_ID, CATEGORY_ID, {
      name: "planning",
      color: undefined,
      icon: undefined,
    });
  });

  it("refuses a new name another category of the user's already has", async () => {
    const { sut, repo } = build(true);

    await expect(sut.execute(update("Travel"))).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(repo.existsByName).toHaveBeenCalledWith(USER_ID, ORG_ID, "Travel");
    expect(repo.update).not.toHaveBeenCalled();
  });
});

// #388: writes skipped the entity, so its name rule never ran on the HTTP path.
describe("UpdateCategory holds a new name to the domain's rule (#388)", () => {
  it.each([["x".repeat(300)], ["   "]])(
    "refuses %j before reading anything",
    async (name) => {
      const { sut, repo } = build(false);

      await expect(sut.execute(update(name))).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect(repo.findById).not.toHaveBeenCalled();
      expect(repo.update).not.toHaveBeenCalled();
    },
  );

  it("checks and stores the trimmed name", async () => {
    const { sut, repo } = build(false);

    await sut.execute(update("  Running  "));

    expect(repo.existsByName).toHaveBeenCalledWith(USER_ID, ORG_ID, "Running");
    expect(repo.update).toHaveBeenCalledWith(
      USER_ID,
      ORG_ID,
      CATEGORY_ID,
      expect.objectContaining({ name: "Running" }),
    );
  });
});
