import { jest } from "@jest/globals";
import { ChangeMemberRole } from "@/features/auth/application/use-cases/ChangeMemberRole.js";
import { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "@/features/auth/domain/repositories/OrganizationInviteRepository.js";
import { Membership } from "@/features/auth/domain/entities/Membership.js";
import { TransactionPort } from "@/shared/application/ports/TransactionPort.js";

const makeMembership = (
  overrides: Partial<{ role: "owner" | "admin" | "member" }> = {},
) =>
  Membership.fromPersistence({
    id: "mem-1",
    userId: "user-target",
    organizationId: "org-1",
    role: overrides.role ?? "member",
    status: "active",
    joinedAt: new Date(),
  });

const owner = (userId: string) =>
  Membership.fromPersistence({
    id: `mem-${userId}`,
    userId,
    organizationId: "org-1",
    role: "owner",
    status: "active",
    joinedAt: new Date(),
  });
const CALLER = owner("user-owner");
const OTHER = owner("user-other-owner");

const build = () => {
  const membershipRepo: jest.Mocked<MembershipRepository> = {
    findById: jest.fn(),
    findByUserAndOrg: jest.fn(),
    findDefaultByUser: jest.fn(),
    findActivePageByUser: jest.fn(),
    findPageByOrganization: jest.fn(),
    findActiveByUsers: jest.fn(),
    findOwnersForUpdate: jest.fn(async () => [CALLER]),
    create: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };
  const inviteRepo: jest.Mocked<OrganizationInviteRepository> = {
    save: jest.fn(),
    findById: jest.fn(),
    findByTokenHash: jest.fn(),
    deletePendingByEmailAndOrg: jest.fn(),
    deletePendingSentBy: jest.fn(),
    findWaitingPage: jest.fn(),
    cancel: jest.fn(),
    replaceTokenHash: jest.fn(),
    spend: jest.fn(),
  };
  const tx: jest.Mocked<TransactionPort> = {
    runInTransaction: jest.fn().mockImplementation((fn: any) => fn("fake-tx")),
  } as never;
  const sut = new ChangeMemberRole(membershipRepo, inviteRepo, tx);
  return { sut, membershipRepo, inviteRepo };
};

describe("ChangeMemberRole", () => {
  beforeEach(() => jest.resetAllMocks());

  it("changes member role when actor is owner", async () => {
    const { sut, membershipRepo } = build();
    const membership = makeMembership({ role: "member" });
    membershipRepo.findById.mockResolvedValue(membership);
    membershipRepo.save.mockResolvedValue(membership);

    await sut.execute({
      membershipId: "mem-1",
      organizationId: "org-1",
      newRole: "admin",
      actorRole: "owner",
      actorUserId: CALLER.userId,
    });

    expect(membershipRepo.save).toHaveBeenCalled();
    expect(membership.role).toBe("admin");
  });

  it("throws 403 when actor is not an owner", async () => {
    const { sut } = build();

    await expect(
      sut.execute({
        membershipId: "mem-1",
        organizationId: "org-1",
        newRole: "admin",
        actorRole: "admin",
        actorUserId: "user-admin",
      }),
    ).rejects.toMatchObject({ kind: "forbidden" });
  });

  // #464: with several owners, one can be demoted while their own request is on its way.
  it("throws 403, and writes nothing, when the actor stopped being an owner meanwhile", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findOwnersForUpdate.mockResolvedValue([OTHER]);
    membershipRepo.findById.mockResolvedValue(makeMembership());

    await expect(
      sut.execute({
        membershipId: "mem-1",
        organizationId: "org-1",
        newRole: "admin",
        actorRole: "owner",
        actorUserId: CALLER.userId,
      }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    expect(membershipRepo.save).not.toHaveBeenCalled();
  });

  it("throws 404 when membership does not exist", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(null);

    await expect(
      sut.execute({
        membershipId: "mem-missing",
        organizationId: "org-1",
        newRole: "admin",
        actorRole: "owner",
        actorUserId: CALLER.userId,
      }),
    ).rejects.toMatchObject({ kind: "not_found" });
  });

  it("throws 404 when membership belongs to a different org", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(makeMembership());

    await expect(
      sut.execute({
        membershipId: "mem-1",
        organizationId: "org-other",
        newRole: "admin",
        actorRole: "owner",
        actorUserId: CALLER.userId,
      }),
    ).rejects.toMatchObject({ kind: "not_found" });
  });

  it("no-ops when role is already the same", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "admin" }),
    );

    await sut.execute({
      membershipId: "mem-1",
      organizationId: "org-1",
      newRole: "admin",
      actorRole: "owner",
      actorUserId: CALLER.userId,
    });

    expect(membershipRepo.save).not.toHaveBeenCalled();
  });

  it("throws 400 when demoting the last owner", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner" }),
    );
    membershipRepo.findOwnersForUpdate.mockResolvedValue([CALLER]);

    await expect(
      sut.execute({
        membershipId: "mem-1",
        organizationId: "org-1",
        newRole: "admin",
        actorRole: "owner",
        actorUserId: CALLER.userId,
      }),
    ).rejects.toMatchObject({ kind: "validation" });
  });

  it("allows demoting an owner when there are multiple owners", async () => {
    const { sut, membershipRepo } = build();
    const membership = makeMembership({ role: "owner" });
    membershipRepo.findById.mockResolvedValue(membership);
    membershipRepo.findOwnersForUpdate.mockResolvedValue([CALLER, OTHER]);
    membershipRepo.save.mockResolvedValue(membership);

    await sut.execute({
      membershipId: "mem-1",
      organizationId: "org-1",
      newRole: "member",
      actorRole: "owner",
      actorUserId: CALLER.userId,
    });

    expect(membershipRepo.save).toHaveBeenCalled();
    expect(membership.role).toBe("member");
  });

  it("locks the owners, then reads the membership, and writes in that transaction (#389)", async () => {
    const { sut, membershipRepo } = build();
    const membership = makeMembership({ role: "owner" });
    membershipRepo.findOwnersForUpdate.mockResolvedValue([CALLER, OTHER]);
    membershipRepo.findById.mockResolvedValue(membership);

    await sut.execute({
      membershipId: "mem-1",
      organizationId: "org-1",
      newRole: "member",
      actorRole: "owner",
      actorUserId: CALLER.userId,
    });

    expect(membershipRepo.findOwnersForUpdate).toHaveBeenCalledWith(
      "org-1",
      "fake-tx",
    );
    expect(membershipRepo.findById).toHaveBeenCalledWith("mem-1", "fake-tx");
    expect(membershipRepo.save).toHaveBeenCalledWith(membership, "fake-tx");
    expect(
      membershipRepo.findOwnersForUpdate.mock.invocationCallOrder[0],
    ).toBeLessThan(membershipRepo.findById.mock.invocationCallOrder[0]);
  });

  // ADR-0144: a role that may not invite ends the invites its holder sent.
  it("deletes the invites of someone who becomes a member, before the role is written", async () => {
    const { sut, membershipRepo, inviteRepo } = build();
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "admin" }),
    );

    await sut.execute({
      membershipId: "mem-1",
      organizationId: "org-1",
      newRole: "member",
      actorRole: "owner",
      actorUserId: CALLER.userId,
    });

    expect(inviteRepo.deletePendingSentBy).toHaveBeenCalledWith(
      "user-target",
      "org-1",
      "fake-tx",
    );
    expect(
      inviteRepo.deletePendingSentBy.mock.invocationCallOrder[0],
    ).toBeLessThan(membershipRepo.save.mock.invocationCallOrder[0]);
  });

  it.each([
    { from: "owner" as const, to: "admin" as const },
    { from: "member" as const, to: "admin" as const },
  ])("keeps the invites of $from who becomes $to", async ({ from, to }) => {
    const { sut, membershipRepo, inviteRepo } = build();
    membershipRepo.findOwnersForUpdate.mockResolvedValue([CALLER, OTHER]);
    membershipRepo.findById.mockResolvedValue(makeMembership({ role: from }));

    await sut.execute({
      membershipId: "mem-1",
      organizationId: "org-1",
      newRole: to,
      actorRole: "owner",
      actorUserId: CALLER.userId,
    });

    expect(membershipRepo.save).toHaveBeenCalled();
    expect(inviteRepo.deletePendingSentBy).not.toHaveBeenCalled();
  });

  it("deletes no invite when the demotion is refused", async () => {
    const { sut, membershipRepo, inviteRepo } = build();
    membershipRepo.findOwnersForUpdate.mockResolvedValue([CALLER]);
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner" }),
    );

    await expect(
      sut.execute({
        membershipId: "mem-1",
        organizationId: "org-1",
        newRole: "member",
        actorRole: "owner",
        actorUserId: CALLER.userId,
      }),
    ).rejects.toMatchObject({ kind: "validation" });
    expect(inviteRepo.deletePendingSentBy).not.toHaveBeenCalled();
  });
});
