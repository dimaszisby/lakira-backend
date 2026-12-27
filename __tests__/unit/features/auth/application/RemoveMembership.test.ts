import { jest } from "@jest/globals";
import { RemoveMembership } from "@/features/auth/application/use-cases/RemoveMembership.js";
import { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "@/features/auth/domain/repositories/OrganizationInviteRepository.js";
import type { OrganizationRepository } from "@/features/auth/domain/repositories/OrganizationRepository.js";
import type { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { Membership } from "@/features/auth/domain/entities/Membership.js";
import { Organization } from "@/features/auth/domain/entities/Organization.js";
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
  const userRepo: jest.Mocked<UserRepository> = {
    existsByEmail: jest.fn(),
    existsByUsername: jest.fn(),
    findById: jest.fn(),
    findByIdForUpdate: jest.fn(async () => makeUser()),
    findByIds: jest.fn(),
    findByEmail: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
  const tx: jest.Mocked<TransactionPort> = {
    runInTransaction: jest.fn().mockImplementation((fn: any) => fn("fake-tx")),
  } as never;
  const orgRepo: jest.Mocked<OrganizationRepository> = {
    findById: jest.fn(),
    findByIds: jest.fn(),
    create: jest.fn(async ({ name, slug }) =>
      Organization.fromPersistence({
        id: "org-new",
        name,
        slug,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      }),
    ),
  };
  const sut = new RemoveMembership(
    membershipRepo,
    inviteRepo,
    userRepo,
    orgRepo,
    tx,
  );
  return { sut, membershipRepo, inviteRepo, userRepo, orgRepo };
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

  // #464: with several owners, one can be demoted while their own request is on its way.
  it("throws 403, and removes nobody, when the actor stopped being an owner meanwhile", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findOwnersForUpdate.mockResolvedValue([OTHER]);
    membershipRepo.findById.mockResolvedValue(makeMembership());

    await expect(
      sut.execute({
        membershipId: "mem-target",
        organizationId: "org-1",
        actorRole: "owner",
        actorUserId: "user-owner",
      }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    expect(membershipRepo.delete).not.toHaveBeenCalled();
  });

  it("allows removing an owner when there are multiple owners", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner" }),
    );
    membershipRepo.findOwnersForUpdate.mockResolvedValue([CALLER, OTHER]);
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
    membershipRepo.findOwnersForUpdate.mockResolvedValue([CALLER, OTHER]);
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner" }),
    );

    await sut.execute({
      membershipId: "mem-target",
      organizationId: "org-1",
      actorRole: "owner",
      actorUserId: "user-owner",
    });

    expect(membershipRepo.findOwnersForUpdate).toHaveBeenCalledWith(
      "org-1",
      "fake-tx",
    );
    expect(membershipRepo.findById).toHaveBeenCalledWith(
      "mem-target",
      "fake-tx",
    );
    expect(membershipRepo.delete).toHaveBeenCalledWith("mem-target", "fake-tx");
    expect(
      membershipRepo.findOwnersForUpdate.mock.invocationCallOrder[0],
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
    userRepo.findByIdForUpdate.mockResolvedValue(null);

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
    membershipRepo.findById.mockResolvedValue(
      makeMembership({ role: "owner", userId: "user-owner" }),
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

  // #464: nobody can sign in without an organization, and no route makes one.
  describe("someone who has no other organization", () => {
    const input = {
      membershipId: "mem-target",
      organizationId: "org-1",
      actorRole: "owner",
      actorUserId: "user-owner",
    };

    it("gets a new one that they own, in the same transaction", async () => {
      const { sut, membershipRepo, orgRepo, userRepo } = build();
      membershipRepo.findById.mockResolvedValue(makeMembership());
      membershipRepo.findDefaultByUser.mockResolvedValue(null);

      await sut.execute(input);

      expect(orgRepo.create).toHaveBeenCalledWith(
        { name: "target", slug: expect.stringMatching(/^target-[0-9a-f]{8}$/) },
        "fake-tx",
      );
      expect(membershipRepo.create).toHaveBeenCalledWith(
        {
          userId: "user-target",
          organizationId: "org-new",
          role: "owner",
          status: "active",
        },
        "fake-tx",
      );
      // Their row is locked before what they have left is read, and that after the removal.
      const order = [
        userRepo.findByIdForUpdate,
        membershipRepo.delete,
        membershipRepo.findDefaultByUser,
      ].map((mock) => (mock as jest.Mock).mock.invocationCallOrder[0]);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(membershipRepo.findDefaultByUser).toHaveBeenCalledWith(
        "user-target",
        "fake-tx",
      );
    });

    it("gets none when they still belong to another", async () => {
      const { sut, membershipRepo, orgRepo } = build();
      membershipRepo.findById.mockResolvedValue(makeMembership());
      membershipRepo.findDefaultByUser.mockResolvedValue(
        makeMembership({ role: "member" }),
      );

      await sut.execute(input);

      expect(membershipRepo.delete).toHaveBeenCalled();
      expect(orgRepo.create).not.toHaveBeenCalled();
      expect(membershipRepo.create).not.toHaveBeenCalled();
    });
  });
});
