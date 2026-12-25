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
      async (
        _userId: string,
        _organizationId: string,
        _name: string,
        _exceptId?: string,
      ) => exists,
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
  // Whether two names differ in case only is Postgres's to say (#437 J46), so the database is
  // asked, and leaves out the category being renamed.
  it("asks for another category with the name, leaving itself out (ADR-0106)", async () => {
    const { sut, repo } = build(false);

    await sut.execute(update("planning"));

    expect(repo.existsByName).toHaveBeenCalledWith(
      USER_ID,
      ORG_ID,
      "planning",
      CATEGORY_ID,
    );
    expect(repo.update).toHaveBeenCalledWith(USER_ID, ORG_ID, CATEGORY_ID, {
      name: "planning",
      color: undefined,
      icon: undefined,
    });
  });

  it("asks nothing when the name is the one it has", async () => {
    const { sut, repo } = build(true);

    await sut.execute(update("Planning"));

    expect(repo.existsByName).not.toHaveBeenCalled();
    expect(repo.update).toHaveBeenCalled();
  });

  it("refuses a new name another category of the user's already has", async () => {
    const { sut, repo } = build(true);

    await expect(sut.execute(update("Travel"))).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(repo.existsByName).toHaveBeenCalledWith(
      USER_ID,
      ORG_ID,
      "Travel",
      CATEGORY_ID,
    );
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

    expect(repo.existsByName).toHaveBeenCalledWith(
      USER_ID,
      ORG_ID,
      "Running",
      CATEGORY_ID,
    );
    expect(repo.update).toHaveBeenCalledWith(
      USER_ID,
      ORG_ID,
      CATEGORY_ID,
      expect.objectContaining({ name: "Running" }),
    );
  });
});
