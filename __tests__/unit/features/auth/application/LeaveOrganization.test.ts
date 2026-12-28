import { jest } from "@jest/globals";
import { LeaveOrganization } from "@/features/auth/application/use-cases/LeaveOrganization.js";
import type { RotateRefreshToken } from "@/features/auth/application/use-cases/RotateRefreshToken.js";
import type { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "@/features/auth/domain/repositories/OrganizationInviteRepository.js";
import type { OrganizationRepository } from "@/features/auth/domain/repositories/OrganizationRepository.js";
import type { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import {
  Membership,
  type MembershipRole,
} from "@/features/auth/domain/entities/Membership.js";
import { Organization } from "@/features/auth/domain/entities/Organization.js";
import logger from "@/utils/logger.js";

/**
 * ADR-0155: anyone but the last owner may leave. What ends the membership runs inside the
 * rotation of the caller's session, so both happen or neither does.
 */
const membershipOf = (
  userId: string,
  role: MembershipRole,
  organizationId = "org-1",
) =>
  Membership.fromPersistence({
    id: `mem-${userId}`,
    userId,
    organizationId,
    role,
    status: "active",
    joinedAt: new Date(),
  });

const makeUser = (passwordVersion = 2) =>
  AuthUser.fromPersistence({
    id: "user-1",
    email: "user@example.com",
    username: "tester",
    passwordHash: "hash",
    passwordVersion,
    isPublicProfile: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const SESSION = {
  accessToken: "new-access-jwt",
  rawRefreshToken: "rotated-refresh-token",
  refreshExpiresAt: new Date("2027-01-07T00:00:00Z"),
};
const OTHER_OWNER = membershipOf("user-2", "owner");

/** `role` is the caller's; `owners` are the ones whose rows the lock returns. */
const build = ({
  role = "member" as MembershipRole,
  owners = [OTHER_OWNER],
} = {}) => {
  const membershipRepo: jest.Mocked<MembershipRepository> = {
    findById: jest.fn(),
    findByUserAndOrg: jest.fn(async () => membershipOf("user-1", role)),
    findDefaultByUser: jest.fn(async () =>
      membershipOf("user-1", "owner", "org-home"),
    ),
    findActivePageByUser: jest.fn(),
    findPageByOrganization: jest.fn(),
    findActiveByUsers: jest.fn(),
    findOwnersForUpdate: jest.fn(async () => owners),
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
    findByIdForUpdate: jest.fn(async () => makeUser()),
    findByIds: jest.fn(),
    findByEmail: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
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
  /** Where the session goes, as the rotation is told. */
  const movedTo: string[] = [];
  const rotateRefreshToken = {
    execute: jest.fn<RotateRefreshToken["execute"]>(async ({ moveOut }) => {
      movedTo.push(await moveOut!("fake-tx" as never));
      return SESSION;
    }),
  };
  const sut = new LeaveOrganization(
    membershipRepo,
    inviteRepo,
    userRepo,
    orgRepo,
    // Only `execute` is called: leaving delegates the whole rotation to it.
    rotateRefreshToken as unknown as RotateRefreshToken,
  );
  return {
    sut,
    membershipRepo,
    inviteRepo,
    userRepo,
    orgRepo,
    rotateRefreshToken,
    movedTo,
  };
};

const INPUT = {
  userId: "user-1",
  organizationId: "org-1",
  passwordVersion: 2,
  rawRefreshToken: "caller-refresh-token",
  userAgent: "Mozilla/5.0",
  ip: "127.0.0.1",
};

describe("LeaveOrganization use case", () => {
  it.each([
    ["member", [OTHER_OWNER]],
    ["admin", [OTHER_OWNER]],
    ["owner", [membershipOf("user-1", "owner"), OTHER_OWNER]],
    // Promoted while this waited for the owners' rows: the other one is still there.
    ["owner", [OTHER_OWNER]],
  ] as const)(
    "ends the membership of a person with the role %s, and moves their session",
    async (role, owners) => {
      const { sut, membershipRepo, rotateRefreshToken, movedTo } = build({
        role,
        owners: [...owners],
      });

      const result = await sut.execute(INPUT);

      expect(result).toEqual(SESSION);
      expect(rotateRefreshToken.execute).toHaveBeenCalledWith({
        rawToken: "caller-refresh-token",
        expectedUserId: "user-1",
        userAgent: "Mozilla/5.0",
        ip: "127.0.0.1",
        moveOut: expect.any(Function),
      });
      expect(membershipRepo.delete).toHaveBeenCalledWith(
        "mem-user-1",
        "fake-tx",
      );
      expect(movedTo).toEqual(["org-home"]);
    },
  );

  it("ends their invites there, with the membership", async () => {
    const { sut, inviteRepo } = build();

    await sut.execute(INPUT);

    expect(inviteRepo.deletePendingSentBy).toHaveBeenCalledWith(
      "user-1",
      "org-1",
      "fake-tx",
    );
    expect(inviteRepo.deletePendingByEmailAndOrg).toHaveBeenCalledWith(
      "user@example.com",
      "org-1",
      "fake-tx",
    );
  });

  it("moves a person who has no other organization into a new one", async () => {
    const { sut, membershipRepo, orgRepo, movedTo } = build();
    membershipRepo.findDefaultByUser.mockResolvedValue(null);

    await sut.execute(INPUT);

    expect(orgRepo.create).toHaveBeenCalledTimes(1);
    expect(movedTo).toEqual(["org-new"]);
  });

  it("refuses the last owner, and ends nothing", async () => {
    const { sut, membershipRepo, inviteRepo } = build({
      role: "owner",
      owners: [membershipOf("user-1", "owner")],
    });

    await expect(sut.execute(INPUT)).rejects.toMatchObject({
      kind: "validation",
    });
    expect(inviteRepo.deletePendingSentBy).not.toHaveBeenCalled();
    expect(membershipRepo.delete).not.toHaveBeenCalled();
  });

  it("locks the owners before it reads the membership (#389)", async () => {
    const { sut, membershipRepo } = build();

    await sut.execute(INPUT);

    expect(membershipRepo.findOwnersForUpdate).toHaveBeenCalledWith(
      "org-1",
      "fake-tx",
    );
    expect(membershipRepo.findByUserAndOrg).toHaveBeenCalledWith(
      "user-1",
      "org-1",
      "fake-tx",
    );
    expect(
      membershipRepo.findOwnersForUpdate.mock.invocationCallOrder[0],
    ).toBeLessThan(membershipRepo.findByUserAndOrg.mock.invocationCallOrder[0]);
  });

  it("answers 401 to a person who was removed meanwhile", async () => {
    const { sut, membershipRepo } = build();
    membershipRepo.findByUserAndOrg.mockResolvedValue(null);

    await expect(sut.execute(INPUT)).rejects.toMatchObject({
      kind: "unauthorized",
    });
    expect(membershipRepo.delete).not.toHaveBeenCalled();
  });

  it.each([
    ["the user is gone", null],
    ["the access token is from before a password change", makeUser(3)],
  ])("answers 401 when %s, before any rotation", async (_case, user) => {
    const { sut, userRepo, rotateRefreshToken } = build();
    userRepo.findById.mockResolvedValue(user);

    await expect(sut.execute(INPUT)).rejects.toMatchObject({
      kind: "unauthorized",
    });
    expect(rotateRefreshToken.execute).not.toHaveBeenCalled();
  });

  it("logs who left what, by id, once it is done", async () => {
    const info = jest.spyOn(logger, "info").mockReturnValue(logger);
    const { sut, rotateRefreshToken } = build();

    await sut.execute(INPUT);
    expect(info).toHaveBeenCalledWith("auth.organization.left", {
      organizationId: "org-1",
      userId: "user-1",
    });

    info.mockClear();
    rotateRefreshToken.execute.mockRejectedValue(new Error("refused"));
    await expect(sut.execute(INPUT)).rejects.toThrow("refused");
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });
});
