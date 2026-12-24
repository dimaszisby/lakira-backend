import { jest } from "@jest/globals";
import type { Model } from "sequelize";
import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { UserRepositorySequelize } from "@/features/auth/infrastructure/persistence/UserRepositorySequelize.js";
import { MembershipRepositorySequelize } from "@/features/auth/infrastructure/persistence/MembershipRepositorySequelize.js";
import { OrganizationRepositorySequelize } from "@/features/auth/infrastructure/persistence/OrganizationRepositorySequelize.js";
import { Organization } from "@/features/auth/domain/entities/Organization.js";
import { MetricCategoryRepositorySequelize } from "@/features/metric-category/infrastructure/persistence/repositories/MetricCategoryRepositorySequelize.js";
import { MetricRepositorySequelize } from "@/features/metric/infrastructure/persistence/repositories/MetricRepositorySequelize.js";
import { models } from "@/infrastructure/db/models.js";
import {
  api,
  authHeader,
  createCategory,
  createTestUser,
} from "../helpers/test-utils.js";
import {
  TEST_ORG_ID,
  createMetricCategoryRow,
  createMetricRow,
  createUserRow,
} from "../helpers/db-fixtures.js";

// Jest compares two errors by message alone, so the class is named too.
const notFound = (message: string) => ({
  constructor: NotFoundError,
  message,
});

/**
 * #424 K44. A use case reads a row, then its repository writes it. Deleted by another request
 * in between, the row was a plain `Error`, or a null the mapper crashed on, and the client got
 * a 500 for something that was simply gone. It is a NotFoundError now, a 404.
 */
const GONE = "00000000-0000-4000-8000-0000000000de";

/** Makes the next `update` on this model's rows succeed, and the row vanish right after. */
const deleteRightAfterUpdate = (model: { prototype: Model }) => {
  const original = model.prototype.update;
  jest.spyOn(model.prototype, "update").mockImplementationOnce(async function (
    this: Model,
    ...args: unknown[]
  ) {
    const result = await (
      original as (...a: unknown[]) => Promise<unknown>
    ).apply(this, args);
    await this.destroy({ force: true });
    return result as never;
  });
};

describe("a row deleted while it is being written (#424 K44)", () => {
  const users = new UserRepositorySequelize();
  const memberships = new MembershipRepositorySequelize();
  const organizations = new OrganizationRepositorySequelize();
  const categories = new MetricCategoryRepositorySequelize();

  afterEach(() => jest.restoreAllMocks());

  const aUser = async () => {
    const row = await createUserRow();
    const user = (await users.findById(row.id))!;
    user.togglePublicProfile(false);
    return user;
  };
  const aMembership = async () => {
    const { id } = await createUserRow();
    return (await memberships.findDefaultByUser(id))!;
  };
  const anOrganization = async () => {
    const row = await models.Organization.create({
      name: "Gone Org",
      slug: `gone-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
    return (await organizations.findById(row.id))!;
  };

  describe("before the write reads it", () => {
    it("a user", async () => {
      const user = await aUser();
      await models.Membership.destroy({ where: { userId: user.id } });
      await models.User.destroy({ where: { id: user.id }, force: true });

      await expect(users.save(user)).rejects.toMatchObject(
        notFound("User not found"),
      );
    });

    it("a membership whose role changes", async () => {
      const membership = await aMembership();
      await models.Membership.destroy({ where: { id: membership.id } });

      await expect(memberships.save(membership)).rejects.toMatchObject(
        notFound("Membership not found"),
      );
    });

    it("a membership that is removed", async () => {
      await expect(memberships.delete(GONE)).rejects.toMatchObject(
        notFound("Membership not found"),
      );
    });

    it("an organization", async () => {
      const organization = Organization.fromPersistence({
        id: GONE,
        name: "Gone",
        slug: "gone",
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      });

      await expect(organizations.save(organization)).rejects.toMatchObject(
        notFound("Organization not found"),
      );
    });

    it("a category", async () => {
      const { id: userId } = await createUserRow();

      await expect(
        categories.update(userId, TEST_ORG_ID, GONE, { color: "#000000" }),
      ).rejects.toMatchObject(notFound("Metric Category not found"));
    });
  });

  describe("between the write and the read after it", () => {
    it("a user", async () => {
      const user = await aUser();
      await models.Membership.destroy({ where: { userId: user.id } });
      deleteRightAfterUpdate(models.User);

      await expect(users.save(user)).rejects.toMatchObject(
        notFound("User not found"),
      );
    });

    it("a membership", async () => {
      const membership = await aMembership();
      membership.changeRole("member");
      deleteRightAfterUpdate(models.Membership);

      await expect(memberships.save(membership)).rejects.toMatchObject(
        notFound("Membership not found"),
      );
    });

    it("an organization", async () => {
      const organization = await anOrganization();
      deleteRightAfterUpdate(models.Organization);

      await expect(organizations.save(organization)).rejects.toMatchObject(
        notFound("Organization not found"),
      );
    });

    it("a category", async () => {
      const { id: userId } = await createUserRow();
      const { id } = await createMetricCategoryRow(userId);
      deleteRightAfterUpdate(models.MetricCategory);

      await expect(
        categories.update(userId, TEST_ORG_ID, id, { color: "#000000" }),
      ).rejects.toMatchObject(notFound("Metric Category not found"));
    });

    // The one that already did, and that the others now share their code with.
    it("a metric", async () => {
      const { id: userId } = await createUserRow();
      const row = await createMetricRow({ userId });
      const metrics = new MetricRepositorySequelize();
      const metric = await metrics.findOwnedById(userId, TEST_ORG_ID, row.id);
      deleteRightAfterUpdate(models.Metric);

      await expect(metrics.save(TEST_ORG_ID, metric)).rejects.toMatchObject(
        notFound("Metric not found"),
      );
    });
  });

  it("answers PUT /metric-categories/{id} with a 404, not a 500", async () => {
    const { token } = await createTestUser();
    const { category } = await createCategory(token);
    deleteRightAfterUpdate(models.MetricCategory);

    const res = await api
      .put(`/api/v1/metric-categories/${category.id}`)
      .set("Authorization", authHeader(token))
      .send({ color: "#000000" });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Metric Category not found");
  });
});
