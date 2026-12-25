import { randomUUID } from "node:crypto";
import { models } from "@/infrastructure/db/models.js";
import {
  api,
  authHeader,
  createVerifiedTestUser,
} from "../helpers/test-utils.js";
import { createUserRow } from "../helpers/db-fixtures.js";

/**
 * Which role may do what is decided in the use case alone (#437 J49). The handler repeated the
 * rule, so either copy could change without the other; this asks the route itself.
 */
type Role = "owner" | "admin" | "member";

/** A caller with `role`, and a colleague who is a member, in one organization. */
const setup = async (role: Role) => {
  const { token, user } = await createVerifiedTestUser();
  const own = await models.Membership.findOne({
    where: { userId: user.id },
    rejectOnEmpty: true,
  });
  await own.update({ role });
  const colleague = await createUserRow();
  const membership = await models.Membership.create({
    id: randomUUID(),
    userId: colleague.id,
    organizationId: own.organizationId,
    role: "member",
    status: "active",
    joinedAt: new Date(),
  });
  const auth = authHeader(token);
  const { organizationId } = own;
  const path = `/api/v1/memberships/${membership.id}`;
  return {
    membership,
    organizationId,
    send: {
      invite: () =>
        api
          .post(`/api/v1/organizations/${organizationId}/invites`)
          .set("Authorization", auth)
          .send({ email: `${randomUUID()}@example.com`, role: "member" }),
      "change a role": () =>
        api.patch(path).set("Authorization", auth).send({ role: "admin" }),
      remove: () => api.delete(path).set("Authorization", auth),
    },
  };
};

const INVITE = "Forbidden: only owner or admin can invite members";
const CHANGE = "Forbidden: only owner can change member roles";
const REMOVE = "Forbidden: only owner can remove members";

describe("what a role may do in its organization", () => {
  it.each([
    ["member", "invite", INVITE],
    ["member", "change a role", CHANGE],
    ["member", "remove", REMOVE],
    ["admin", "change a role", CHANGE],
    ["admin", "remove", REMOVE],
  ] as const)(
    "refuses a caller who is %s: %s",
    async (role, action, message) => {
      const { send, membership, organizationId } = await setup(role);

      const res = await send[action]();

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ status: "fail", message });
      await membership.reload();
      expect(membership).toMatchObject({ role: "member", status: "active" });
      expect(
        await models.OrganizationInvite.count({ where: { organizationId } }),
      ).toBe(0);
    },
  );

  it.each([
    ["admin", "invite", 201],
    ["owner", "invite", 201],
    ["owner", "change a role", 200],
    ["owner", "remove", 200],
  ] as const)("lets a caller who is %s: %s", async (role, action, status) => {
    const { send } = await setup(role);

    expect((await send[action]()).status).toBe(status);
  });
});
