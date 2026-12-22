import { describe, it, expect, jest } from "@jest/globals";
import { CreateCategory } from "@/features/metric-category/application/use-cases/CreateCategory.js";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";

const USER_ID = "user-1";
const ORG_ID = "org-1";

function build() {
  const repo = {
    existsByName: jest.fn(
      async (_userId: string, _organizationId: string, _name: string) => false,
    ),
    create: jest.fn(
      async (_userId: string, _organizationId: string, data: object) => data,
    ),
  };
  const cache = {
    isEnabled: () => false,
    delByPattern: jest.fn(async () => undefined),
  };
  const sut = new CreateCategory(repo as any, cache as any);
  return { sut, repo };
}

const create = (name: string) => ({
  userId: USER_ID,
  organizationId: ORG_ID,
  name,
  color: "#fff000",
  icon: "x",
});

// #388: writes skipped the entity, so its name rule never ran on the HTTP path.
describe("CreateCategory holds the name to the domain's rule (#388)", () => {
  it.each([["x".repeat(300)], ["x".repeat(65)], ["   "]])(
    "refuses %j before it reaches the repository",
    async (name) => {
      const { sut, repo } = build();

      await expect(sut.execute(create(name))).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect(repo.existsByName).not.toHaveBeenCalled();
      expect(repo.create).not.toHaveBeenCalled();
    },
  );

  it("checks and stores the trimmed name", async () => {
    const { sut, repo } = build();

    await sut.execute(create("  Running  "));

    expect(repo.existsByName).toHaveBeenCalledWith(USER_ID, ORG_ID, "Running");
    expect(repo.create).toHaveBeenCalledWith(
      USER_ID,
      ORG_ID,
      expect.objectContaining({ name: "Running" }),
    );
  });

  it("takes a name of 64 characters", async () => {
    const { sut, repo } = build();

    await sut.execute(create("x".repeat(64)));

    expect(repo.create).toHaveBeenCalled();
  });
});
