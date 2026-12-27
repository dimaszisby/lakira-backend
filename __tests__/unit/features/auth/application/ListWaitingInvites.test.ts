import { jest } from "@jest/globals";
import { ListWaitingInvites } from "@/features/auth/application/queries/ListWaitingInvites.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import {
  Membership,
  type MembershipRole,
} from "@/features/auth/domain/entities/Membership.js";
import { OrganizationInvite } from "@/features/auth/domain/entities/OrganizationInvite.js";
import type { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "@/features/auth/domain/repositories/OrganizationInviteRepository.js";
import type { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";

const SENT = new Date("2026-12-27T09:00:00.000Z");
const EXPIRES = new Date("2027-01-03T09:00:00.000Z");
const PAGE = { limit: 100 };

const inviteFrom = (
  id: string,
  invitedByUserId: string | null,
  inviterPasswordVersion: number | null = 1,
) =>
  OrganizationInvite.fromPersistence({
    id,
    organizationId: "org-1",
    email: `${id}@example.com`,
    role: "member",
    tokenHash: "the-hash",
    expiresAt: EXPIRES,
    acceptedAt: null,
    invitedByUserId,
    inviterPasswordVersion,
    createdAt: SENT,
  });

const user = (id: string, passwordVersion = 1) =>
  AuthUser.fromPersistence({
    id,
    email: `${id}@example.com`,
    username: `name-of-${id}`,
    passwordHash: "hash",
    passwordVersion,
    isPublicProfile: true,
    createdAt: SENT,
    updatedAt: SENT,
    deletedAt: null,
  });

const membership = (userId: string, role: MembershipRole) =>
  Membership.fromPersistence({
    id: `m-${userId}`,
    userId,
    organizationId: "org-1",
    role,
    status: "active",
    joinedAt: SENT,
  });

const build = (
  invites: OrganizationInvite[],
  users: AuthUser[] = [],
  memberships: Membership[] = [],
) => {
  const next = { createdAt: SENT, id: "last-read" };
  const findWaitingPage = jest.fn(async () => ({ items: invites, next }));
  const findByIds = jest.fn(async () => users);
  const findActiveByUsers = jest.fn(async () => memberships);
  const sut = new ListWaitingInvites(
    { findWaitingPage } as unknown as OrganizationInviteRepository,
    { findActiveByUsers } as unknown as MembershipRepository,
    { findByIds } as unknown as UserRepository,
  );
  const execute = (actorRole = "owner") =>
    sut.execute({ organizationId: "org-1", actorRole, page: PAGE });
  return { execute, next, findWaitingPage, findByIds, findActiveByUsers };
};

describe("ListWaitingInvites query", () => {
  it("refuses a member before anything is read", async () => {
    const { execute, findWaitingPage } = build([]);

    await expect(execute("member")).rejects.toMatchObject({
      kind: "forbidden",
    });
    expect(findWaitingPage).not.toHaveBeenCalled();
  });

  it("gives each invite with its sender, and never its token's hash", async () => {
    const { execute, next } = build(
      [inviteFrom("a", "u1")],
      [user("u1")],
      [membership("u1", "admin")],
    );

    const result = await execute("admin");

    expect(result).toEqual({
      invites: [
        {
          inviteId: "a",
          email: "a@example.com",
          role: "member",
          invitedBy: { userId: "u1", username: "name-of-u1" },
          createdAt: SENT.toISOString(),
          expiresAt: EXPIRES.toISOString(),
        },
      ],
      next,
    });
  });

  it("reads each sender once, however many invites they sent", async () => {
    const { execute, findByIds, findActiveByUsers } = build(
      [inviteFrom("a", "u1"), inviteFrom("b", "u1"), inviteFrom("c", null)],
      [user("u1")],
      [membership("u1", "owner")],
    );

    await execute();

    expect(findByIds).toHaveBeenCalledWith(["u1"]);
    expect(findActiveByUsers).toHaveBeenCalledWith(["u1"], "org-1");
  });

  // The rule AcceptInvite refuses an invite by (ADR-0144).
  it("leaves out what could not be accepted, and still says where the page ended", async () => {
    const { execute, next } = build(
      [
        inviteFrom("works", "u1"),
        inviteFrom("no-sender", null, null),
        inviteFrom("old-password", "u2"),
        inviteFrom("sender-gone", "u3"),
        inviteFrom("sender-left", "u4"),
        inviteFrom("sender-is-a-member", "u5"),
      ],
      [user("u1"), user("u2", 2), user("u4"), user("u5")],
      [
        membership("u1", "admin"),
        membership("u2", "admin"),
        membership("u5", "member"),
      ],
    );

    const result = await execute();

    expect(result.invites.map(({ inviteId }) => inviteId)).toEqual(["works"]);
    expect(result.next).toBe(next);
  });
});
