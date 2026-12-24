import { jest } from "@jest/globals";
import { SwitchOrganization } from "@/features/auth/application/use-cases/SwitchOrganization.js";
import type { RotateRefreshToken } from "@/features/auth/application/use-cases/RotateRefreshToken.js";
import { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { Membership } from "@/features/auth/domain/entities/Membership.js";

/**
 * ADR-0120 (K3 of the dated run of 2026-12-16): a switch checks the membership and the
 * access token's password version, then rotates the caller's own refresh cookie into the
 * target organization. It revokes no session itself, and the access token alone mints
 * nothing.
 */
// The access token in INPUT holds version 2, as this user does unless a test says otherwise.
const REFRESH_EXPIRES_AT = new Date("2027-01-07T00:00:00Z");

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

const makeMembership = (
  overrides: Partial<Parameters<typeof Membership.fromPersistence>[0]> = {},
) =>
  Membership.fromPersistence({
    id: "mem-1",
    userId: "user-1",
    organizationId: "org-2",
    role: "admin",
    status: "active",
    joinedAt: new Date(),
    ...overrides,
  });

const build = () => {
  const membershipRepo: jest.Mocked<MembershipRepository> = {
    findById: jest.fn(),
    findByUserAndOrg: jest.fn(),
    findDefaultByUser: jest.fn(),
    findAllByUser: jest.fn(),
    findAllByOrganization: jest.fn(),
    findActivePageByUser: jest.fn(),
    findPageByOrganization: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    countOwnersForUpdate: jest.fn(),
    delete: jest.fn(),
  };
  const userRepo: jest.Mocked<UserRepository> = {
    existsByEmail: jest.fn(),
    existsByUsername: jest.fn(),
    findById: jest.fn(),
    findByIdForUpdate: jest.fn(),
    findByIds: jest.fn(),
    findByEmail: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
  const rotateRefreshToken = {
    execute: jest.fn<RotateRefreshToken["execute"]>().mockResolvedValue({
      accessToken: "new-access-jwt",
      rawRefreshToken: "rotated-refresh-token",
      refreshExpiresAt: REFRESH_EXPIRES_AT,
    }),
  };
  const sut = new SwitchOrganization(
    membershipRepo,
    userRepo,
    // Only `execute` is called: the switch delegates the whole rotation to it.
    rotateRefreshToken as unknown as RotateRefreshToken,
  );
  return { sut, membershipRepo, userRepo, rotateRefreshToken };
};

const INPUT = {
  userId: "user-1",
  organizationId: "org-2",
  passwordVersion: 2,
  rawRefreshToken: "caller-refresh-token",
  userAgent: "Mozilla/5.0",
  ip: "127.0.0.1",
};

describe("SwitchOrganization use case", () => {
  beforeEach(() => jest.clearAllMocks());

  it("rotates the caller's refresh token into the target organization", async () => {
    const { sut, membershipRepo, userRepo, rotateRefreshToken } = build();
    membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());
    userRepo.findById.mockResolvedValue(makeUser());

    const result = await sut.execute(INPUT);

    expect(result).toEqual({
      accessToken: "new-access-jwt",
      rawRefreshToken: "rotated-refresh-token",
      refreshExpiresAt: REFRESH_EXPIRES_AT,
    });
    expect(rotateRefreshToken.execute).toHaveBeenCalledTimes(1);
    expect(rotateRefreshToken.execute).toHaveBeenCalledWith({
      rawToken: "caller-refresh-token",
      organizationId: "org-2",
      expectedUserId: "user-1",
      userAgent: "Mozilla/5.0",
      ip: "127.0.0.1",
    });
  });

  it("lets the rotation's refusal through", async () => {
    const { sut, membershipRepo, userRepo, rotateRefreshToken } = build();
    membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());
    userRepo.findById.mockResolvedValue(makeUser());
    const refused = new Error("Unauthorized: Invalid refresh token");
    rotateRefreshToken.execute.mockRejectedValueOnce(refused);

    await expect(sut.execute(INPUT)).rejects.toBe(refused);
  });

  it.each([
    ["no membership", null],
    ["an inactive membership", "removed"],
  ] as const)(
    "throws 403 for %s, before any rotation",
    async (_case, status) => {
      const { sut, membershipRepo, rotateRefreshToken } = build();
      membershipRepo.findByUserAndOrg.mockResolvedValue(
        status === null ? null : makeMembership({ status }),
      );

      await expect(sut.execute(INPUT)).rejects.toMatchObject({
        kind: "forbidden",
      });
      expect(rotateRefreshToken.execute).not.toHaveBeenCalled();
    },
  );

  it("throws 401 when the user is not found, before any rotation", async () => {
    const { sut, membershipRepo, userRepo, rotateRefreshToken } = build();
    membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());
    userRepo.findById.mockResolvedValue(null);

    await expect(sut.execute(INPUT)).rejects.toMatchObject({
      kind: "unauthorized",
    });
    expect(rotateRefreshToken.execute).not.toHaveBeenCalled();
  });

  // ADR-0109, #387 review H1: a token from before a password change cannot switch, and
  // touches no session trying.
  it("refuses an access token whose password version is behind the user's", async () => {
    const { sut, membershipRepo, userRepo, rotateRefreshToken } = build();
    membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());
    userRepo.findById.mockResolvedValue(makeUser(3));

    await expect(sut.execute(INPUT)).rejects.toMatchObject({
      kind: "unauthorized",
    });
    expect(rotateRefreshToken.execute).not.toHaveBeenCalled();
  });
});
