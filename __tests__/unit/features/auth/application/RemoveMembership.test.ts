import { jest } from "@jest/globals";
import { RemoveMembership } from "@/features/auth/application/use-cases/RemoveMembership.js";
import { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "@/features/auth/domain/repositories/OrganizationInviteRepository.js";
import type { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { Membership } from "@/features/auth/domain/entities/Membership.js";
import { TransactionPort } from "@/shared/application/ports/TransactionPort.js";

const makeMembership = (
  overrides: Partial<{
    userId: string;
    role: "owner" | "admin" | "member";
  }> = {},
) =>
  Membership.fromPersistence({
    id: "mem-target",
    userId: overrides.userId ?? "user-target",
    organizationId: "org-1",
    role: overrides.role ?? "member",
    status: "active",
    joinedAt: new Date(),
  });

const makeUser = () =>
  AuthUser.fromPersistence({
    id: "user-target",
    email: "target@example.com",
    username: "target",
    passwordHash: "hash",
    isPublicProfile: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const build = () => {
  const membershipRepo: jest.Mocked<MembershipRepository> = {
    findById: jest.fn(),
    findByUserAndOrg: jest.fn(),
    findDefaultByUser: jest.fn(),
    findActivePageByUser: jest.fn(),
    findPageByOrganization: jest.fn(),
    findActiveByUsers: jest.fn(),
    countOwnersForUpdate: jest.fn(),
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
  const userRepo: jest.Mocked<UserRepository> = {
    existsByEmail: jest.fn(),
    existsByUsername: jest.fn(),
    findById: jest.fn(async () => makeUser()),
    findByIdForUpdate: jest.fn(),
    findByIds: jest.fn(),
    findByEmail: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
  const tx: jest.Mocked<TransactionPort> = {
    runInTransaction: jest.fn().mockImplementation((fn: any) => fn("fake-tx")),
  } as never;
  const sut = new RemoveMembership(membershipRepo, inviteRepo, userRepo, tx);
  return { sut, membershipRepo, inviteRepo, userRepo };
};

describe("RemoveMembership", () => {
  beforeEach(() => jest.resetAllMocks());

  it("removes a member when actor is owner", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(makeMembership());
    membershipRepo.delete.mockResolvedValue(undefined);

    await sut.execute({
      membershipId: "mem-target",
      organizationId: "org-1",
      actorRole: "owner",
      actorUserId: "user-owner",
    });

    expect(membershipRepo.delete).toHaveBeenCalledWith("mem-target", "fake-tx");
  });

  it("throws 403 when actor is not an owner", async () => {
    const { sut } = build();

    await expect(
      sut.execute({
        membershipId: "mem-target",
        organizationId: "org-1",
        actorRole: "admin",
        actorUserId: "user-admin",
      }),
    ).rejects.toMatchObject({ kind: "forbidden" });
  });

  it("throws 404 when membership does not exist", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(null);

    await expect(
      sut.execute({
        membershipId: "mem-missing",
        organizationId: "org-1",
        actorRole: "owner",
        actorUserId: "user-owner",
      }),
    ).rejects.toMatchObject({ kind: "not_found" });
  });

  it("throws 404 when membership belongs to a different org", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(makeMembership());

    await expect(
      sut.execute({
        membershipId: "mem-target",
        organizationId: "org-other",
        actorRole: "owner",
        actorUserId: "user-owner",
      }),
    ).rejects.toMatchObject({ kind: "not_found" });
  });

  it("throws 400 when trying to remove yourself", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ userId: "user-owner" }),
    );

    await expect(
      sut.execute({
        membershipId: "mem-target",
        organizationId: "org-1",
        actorRole: "owner",
        actorUserId: "user-owner",
      }),
    ).rejects.toMatchObject({ kind: "validation" });
  });

  it("throws 400 when removing the last owner", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner" }),
    );
    membershipRepo.countOwnersForUpdate.mockResolvedValue(1);

    await expect(
      sut.execute({
        membershipId: "mem-target",
        organizationId: "org-1",
        actorRole: "owner",
        actorUserId: "user-owner",
      }),
    ).rejects.toMatchObject({ kind: "validation" });
  });

  it("allows removing an owner when there are multiple owners", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner" }),
    );
    membershipRepo.countOwnersForUpdate.mockResolvedValue(2);
    membershipRepo.delete.mockResolvedValue(undefined);

    await sut.execute({
      membershipId: "mem-target",
      organizationId: "org-1",
      actorRole: "owner",
      actorUserId: "user-owner",
    });

    expect(membershipRepo.delete).toHaveBeenCalledWith("mem-target", "fake-tx");
  });

  it("locks the owners, then reads the membership, and deletes in that transaction (#389)", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.countOwnersForUpdate.mockResolvedValue(2);
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner" }),
    );

    await sut.execute({
      membershipId: "mem-target",
      organizationId: "org-1",
      actorRole: "owner",
      actorUserId: "user-owner",
    });

    expect(membershipRepo.countOwnersForUpdate).toHaveBeenCalledWith(
      "org-1",
      "fake-tx",
    );
    expect(membershipRepo.findById).toHaveBeenCalledWith(
      "mem-target",
      "fake-tx",
    );
    expect(membershipRepo.delete).toHaveBeenCalledWith("mem-target", "fake-tx");
    expect(
      membershipRepo.countOwnersForUpdate.mock.invocationCallOrder[0],
    ).toBeLessThan(membershipRepo.findById.mock.invocationCallOrder[0]);
  });

  // ADR-0144: the invites they sent, and the one that waits for their own address.
  it("deletes the person's invites before the membership, in that transaction", async () => {
    const { sut, membershipRepo, inviteRepo } = build();
    membershipRepo.findById.mockResolvedValue(makeMembership());

    await sut.execute({
      membershipId: "mem-target",
      organizationId: "org-1",
      actorRole: "owner",
      actorUserId: "user-owner",
    });

    expect(inviteRepo.deletePendingSentBy).toHaveBeenCalledWith(
      "user-target",
      "org-1",
      "fake-tx",
    );
    expect(inviteRepo.deletePendingByEmailAndOrg).toHaveBeenCalledWith(
      "target@example.com",
      "org-1",
      "fake-tx",
    );
    const deleted = membershipRepo.delete.mock.invocationCallOrder[0];
    for (const mock of [
      inviteRepo.deletePendingSentBy.mock,
      inviteRepo.deletePendingByEmailAndOrg.mock,
    ]) {
      expect(mock.invocationCallOrder[0]).toBeLessThan(deleted);
    }
  });

  it("still removes a person whose account is gone", async () => {
    const { sut, membershipRepo, inviteRepo, userRepo } = build();
    membershipRepo.findById.mockResolvedValue(makeMembership());
    userRepo.findById.mockResolvedValue(null);

    await sut.execute({
      membershipId: "mem-target",
      organizationId: "org-1",
      actorRole: "owner",
      actorUserId: "user-owner",
    });

    expect(inviteRepo.deletePendingSentBy).toHaveBeenCalled();
    expect(inviteRepo.deletePendingByEmailAndOrg).not.toHaveBeenCalled();
    expect(membershipRepo.delete).toHaveBeenCalledWith("mem-target", "fake-tx");
  });

  it("deletes no invite when the removal is refused", async () => {
    const { sut, membershipRepo, inviteRepo } = build();
    membershipRepo.countOwnersForUpdate.mockResolvedValue(1);
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner" }),
    );

    await expect(
      sut.execute({
        membershipId: "mem-target",
        organizationId: "org-1",
        actorRole: "owner",
        actorUserId: "user-owner",
      }),
    ).rejects.toMatchObject({ kind: "validation" });
    expect(inviteRepo.deletePendingSentBy).not.toHaveBeenCalled();
    expect(inviteRepo.deletePendingByEmailAndOrg).not.toHaveBeenCalled();
  });
});
