import { models } from "@/infrastructure/db/models.js";
import { ChangeMemberRole } from "@/features/auth/application/use-cases/ChangeMemberRole.js";
import { RemoveMembership } from "@/features/auth/application/use-cases/RemoveMembership.js";
import { MembershipRepositorySequelize } from "@/features/auth/infrastructure/persistence/MembershipRepositorySequelize.js";
import { OrganizationInviteRepositorySequelize } from "@/features/auth/infrastructure/persistence/OrganizationInviteRepositorySequelize.js";
import { OrganizationRepositorySequelize } from "@/features/auth/infrastructure/persistence/OrganizationRepositorySequelize.js";
import { UserRepositorySequelize } from "@/features/auth/infrastructure/persistence/UserRepositorySequelize.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import { api, authHeader, createTestUser } from "../helpers/test-utils.js";
import {
  createGate,
  openEveryGate,
  untilALockIsWaitedFor,
} from "../helpers/gate.js";

/**
 * #389, Q3. An organization keeps an owner when two of them demote or remove each
 * other at once: the second request acts on what the first committed, and by then its
 * caller is no longer an owner (#464).
 */

const membershipOf = async (userId: string, organizationId: string) => {
  const row = await models.Membership.findOne({
    where: { userId, organizationId },
  });
  if (!row) throw new Error("no membership");
  return row;
};

/** The caller's organization, with a second member who holds `role`. */
const organizationWith = async (role: "owner" | "admin") => {
  const caller = await createTestUser();
  const other = await createTestUser();
  const { organizationId } = (await models.Membership.findOne({
    where: { userId: caller.user.id },
  }))!;
  const theirs = await models.Membership.create({
    userId: other.user.id,
    organizationId,
    role: role === "owner" ? "member" : role,
    status: "active",
    joinedAt: new Date(),
  });
  if (role === "owner") {
    const made = await api
      .post(`/api/v1/memberships/${theirs.id}/make-owner`)
      .set("Authorization", authHeader(caller.token))
      .send({ currentPassword: caller.payload.password });
    expect(made.status).toBe(200);
  }
  return {
    organizationId,
    token: caller.token,
    callerUserId: caller.user.id as string,
    otherUserId: other.user.id as string,
    callerMembershipId: (await membershipOf(caller.user.id, organizationId)).id,
    otherMembershipId: theirs.id,
  };
};

/** The server's use cases, held once they have checked and are about to write. */
const heldAtTheWrite = () => {
  const gate = createGate();
  class HeldMemberships extends MembershipRepositorySequelize {
    override async save(
      ...args: Parameters<MembershipRepositorySequelize["save"]>
    ) {
      await gate.pass();
      return super.save(...args);
    }
    override async delete(
      ...args: Parameters<MembershipRepositorySequelize["delete"]>
    ) {
      await gate.pass();
      return super.delete(...args);
    }
  }
  const memberships = new HeldMemberships();
  const invites = new OrganizationInviteRepositorySequelize();
  const tx = new SequelizeTransactionPort();
  return {
    gate,
    changeRole: new ChangeMemberRole(memberships, invites, tx),
    remove: new RemoveMembership(
      memberships,
      invites,
      new UserRepositorySequelize(),
      new OrganizationRepositorySequelize(),
      tx,
    ),
  };
};

const demoteByApi = (membershipId: string, token: string) =>
  api
    .patch(`/api/v1/memberships/${membershipId}`)
    .set("Authorization", authHeader(token))
    .send({ role: "member" })
    .then((res) => res);

const removeByApi = (membershipId: string, token: string) =>
  api
    .delete(`/api/v1/memberships/${membershipId}`)
    .set("Authorization", authHeader(token))
    .then((res) => res);

afterEach(openEveryGate);

describe("two owners who act on each other at once leave one owner (#389)", () => {
  it.each([
    { first: "demotes", second: "demotes" },
    { first: "removes", second: "removes" },
    { first: "demotes", second: "removes" },
    { first: "removes", second: "demotes" },
  ])("one $first the other, who $second them", async ({ first, second }) => {
    const org = await organizationWith("owner");
    const held = heldAtTheWrite();

    // The other owner acts on the caller, and is held before the write.
    const firstDone =
      first === "demotes"
        ? held.changeRole.execute({
            membershipId: org.callerMembershipId,
            organizationId: org.organizationId,
            newRole: "member",
            actorRole: "owner",
            actorUserId: org.otherUserId,
          })
        : held.remove.execute({
            membershipId: org.callerMembershipId,
            organizationId: org.organizationId,
            actorRole: "owner",
            actorUserId: org.otherUserId,
          });
    await held.gate.reached;

    // The caller acts on the other owner meanwhile.
    const act = second === "demotes" ? demoteByApi : removeByApi;
    const secondDone = act(org.otherMembershipId, org.token);
    await Promise.race([untilALockIsWaitedFor(), secondDone]);
    held.gate.open();
    const [, refused] = await Promise.all([firstDone, secondDone]);

    const owners = await models.Membership.findAll({
      where: { organizationId: org.organizationId, role: "owner" },
    });
    expect(owners.map((row) => row.userId)).toEqual([org.otherUserId]);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toMatch(/^Forbidden: only owner can /);
  });

  it("still lets an owner demote another while a second one stays", async () => {
    const org = await organizationWith("owner");

    const res = await demoteByApi(org.otherMembershipId, org.token);

    expect(res.status).toBe(200);
    expect((await membershipOf(org.otherUserId, org.organizationId)).role).toBe(
      "member",
    );
  });
});

describe("a second request for a member who is being removed (#389)", () => {
  it.each([
    { request: "a role change", act: demoteByApi },
    { request: "another removal", act: removeByApi },
  ])("$request answers 404 once the removal commits", async ({ act }) => {
    const org = await organizationWith("admin");
    const held = heldAtTheWrite();
    const removal = held.remove.execute({
      membershipId: org.otherMembershipId,
      organizationId: org.organizationId,
      actorRole: "owner",
      actorUserId: org.callerUserId,
    });
    await held.gate.reached;

    const second = act(org.otherMembershipId, org.token);
    await Promise.race([untilALockIsWaitedFor(), second]);
    held.gate.open();
    const [, res] = await Promise.all([removal, second]);

    expect(res.status).toBe(404);
  });
});
