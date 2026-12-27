import { jest } from "@jest/globals";
import { LoginUser } from "@/features/auth/application/use-cases/LoginUser.js";
import { IssueRefreshToken } from "@/features/auth/application/use-cases/IssueRefreshToken.js";
import { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import { PasswordHasher } from "@/features/auth/application/ports/PasswordHasher.js";
import { TokenProvider } from "@/features/auth/application/ports/TokenProvider.js";
import { RefreshTokenRepository } from "@/features/auth/domain/repositories/RefreshTokenRepository.js";
import { TokenHasher } from "@/features/auth/application/ports/TokenHasher.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { Membership } from "@/features/auth/domain/entities/Membership.js";
import {
  TooManyAttemptsError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import type { LoginAttemptsPort } from "@/features/auth/application/ports/LoginAttemptsPort.js";

const makeUser = (passwordVersion = 0) =>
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

const makeMembership = () =>
  Membership.fromPersistence({
    id: "mem-1",
    userId: "user-1",
    organizationId: "org-1",
    role: "owner",
    status: "active",
    joinedAt: new Date(),
  });

const build = () => {
  const repo: jest.Mocked<UserRepository> = {
    existsByEmail: jest.fn(),
    existsByUsername: jest.fn(),
    findById: jest.fn(),
    findByIdForUpdate: jest.fn(),
    findByIds: jest.fn(),
    findByEmail: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
  const membershipRepo: jest.Mocked<MembershipRepository> = {
    findById: jest.fn(),
    findByUserAndOrg: jest.fn(),
    findDefaultByUser: jest.fn(),
    findActivePageByUser: jest.fn(),
    findPageByOrganization: jest.fn(),
    findActiveByUsers: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    countOwnersForUpdate: jest.fn(),
    delete: jest.fn(),
  };
  const hasher: jest.Mocked<PasswordHasher> = {
    // The dummy hash an unknown address is compared against (#317 Y9).
    hash: jest.fn<PasswordHasher["hash"]>().mockResolvedValue("$2b$10$dummy"),
    compare: jest.fn(),
  };
  const token: jest.Mocked<TokenProvider> = {
    sign: jest.fn(),
    verify: jest.fn(),
  };
  const refreshTokenRepo: jest.Mocked<RefreshTokenRepository> = {
    save: jest.fn(),
    findByTokenHash: jest.fn(),
    findByTokenHashForUpdate: jest.fn(),
    familyStartedAt: jest.fn(),
    revokeFamily: jest.fn(),
    revokeAllForUser: jest.fn(),
    familiesStartedAt: jest.fn(),
    findLiveByUser: jest.fn(),
    findOpenFamilyIds: jest.fn(),
    isFamilyOpen: jest.fn(),
  };
  const tokenHasher: jest.Mocked<TokenHasher> = {
    generate: jest
      .fn<TokenHasher["generate"]>()
      .mockReturnValue("raw-refresh-token"),
    hash: jest.fn<TokenHasher["hash"]>().mockReturnValue("hashed-token"),
  };
  const issueRefreshToken = new IssueRefreshToken(
    refreshTokenRepo,
    tokenHasher,
    { unusedDays: 14, totalDays: 30 },
  );
  const attempts: jest.Mocked<LoginAttemptsPort> = {
    reserve: jest.fn(),
    reset: jest.fn(),
  };
  const sut = new LoginUser(
    repo,
    membershipRepo,
    hasher,
    token,
    issueRefreshToken,
    attempts,
  );
  return {
    sut,
    repo,
    membershipRepo,
    hasher,
    token,
    refreshTokenRepo,
    attempts,
  };
};

describe("LoginUser use case", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("returns token and refresh token when credentials are valid", async () => {
    const {
      sut,
      repo,
      membershipRepo,
      hasher,
      token,
      refreshTokenRepo,
      attempts,
    } = build();
    const user = makeUser();
    repo.findByEmail.mockResolvedValue(user);
    membershipRepo.findDefaultByUser.mockResolvedValue(makeMembership());
    hasher.compare.mockResolvedValue(true);
    token.sign.mockReturnValue("jwt");
    refreshTokenRepo.save.mockResolvedValue(undefined);

    const result = await sut.execute({
      email: " User@example.com ",
      password: "Password123!",
    });

    expect(repo.findByEmail).toHaveBeenCalledWith("user@example.com");
    expect(hasher.compare).toHaveBeenCalledWith("Password123!", "hash");
    expect(result.user).toEqual(user);
    expect(result.token).toBe("jwt");
    expect(result.rawRefreshToken).toBeDefined();
    // The token's own end, which the cookie takes (ADR-0130).
    expect(result.refreshExpiresAt).toEqual(
      refreshTokenRepo.save.mock.calls[0]![0].expiresAt,
    );
    expect(refreshTokenRepo.save).toHaveBeenCalled();
    // A verified password clears the count, under the address as typed, which is
    // what the edge reserved under (#386).
    expect(attempts.reset).toHaveBeenCalledWith(" User@example.com ");
  });

  // ADR-0109 (#387): the session carries the version read with the verified hash.
  it("stamps the access and refresh tokens with the user's password version", async () => {
    const { sut, repo, membershipRepo, hasher, token, refreshTokenRepo } =
      build();
    repo.findByEmail.mockResolvedValue(makeUser(4));
    membershipRepo.findDefaultByUser.mockResolvedValue(makeMembership());
    hasher.compare.mockResolvedValue(true);
    token.sign.mockReturnValue("jwt");
    refreshTokenRepo.save.mockResolvedValue(undefined);

    await sut.execute({ email: "user@example.com", password: "Password123!" });

    expect(token.sign).toHaveBeenCalledWith(expect.objectContaining({ pv: 4 }));
    expect(refreshTokenRepo.save.mock.calls[0]![0].passwordVersion).toBe(4);
  });

  // ADR-0148: wrong passwords are counted per session, so the token names its own.
  it("names the session it opens in the access token", async () => {
    const { sut, repo, membershipRepo, hasher, token, refreshTokenRepo } =
      build();
    repo.findByEmail.mockResolvedValue(makeUser());
    membershipRepo.findDefaultByUser.mockResolvedValue(makeMembership());
    hasher.compare.mockResolvedValue(true);

    await sut.execute({ email: "user@example.com", password: "Password123!" });

    const { familyId } = refreshTokenRepo.save.mock.calls[0]![0];
    expect(familyId).toEqual(expect.any(String));
    expect(token.sign).toHaveBeenCalledWith(
      expect.objectContaining({ sid: familyId }),
    );
  });

  // #386: every attempt is counted before it is judged, so a refusal here records
  // nothing more, and only a verified password clears the count.
  // #320 R7 (ADR-0116): the count was the HTTP controller's; the use case takes it,
  // first, under the address as it was typed (#386).
  it("counts the attempt before it looks anything up", async () => {
    const { sut, repo, hasher, attempts } = build();
    repo.findByEmail.mockResolvedValue(makeUser());
    hasher.compare.mockResolvedValue(false);

    await sut
      .execute({ email: " User@example.com ", password: "wrong" })
      .catch(() => undefined);

    expect(attempts.reserve).toHaveBeenCalledWith(" User@example.com ");
    expect(attempts.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      repo.findByEmail.mock.invocationCallOrder[0],
    );
  });

  it("refuses past the limit with no lookup and no comparison", async () => {
    const { sut, repo, hasher, attempts } = build();
    const refusal = new TooManyAttemptsError("Too many", 900);
    attempts.reserve.mockRejectedValue(refusal);

    await expect(
      sut.execute({ email: "user@example.com", password: "Password123!" }),
    ).rejects.toBe(refusal);
    expect(repo.findByEmail).not.toHaveBeenCalled();
    expect(hasher.compare).not.toHaveBeenCalled();
    expect(attempts.reset).not.toHaveBeenCalled();
  });

  it("throws, and clears nothing, when user is not found", async () => {
    const { sut, repo, attempts } = build();
    repo.findByEmail.mockResolvedValue(null);

    await expect(
      sut.execute({ email: "Missing@example.com", password: "Password123!" }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(attempts.reset).not.toHaveBeenCalled();
  });

  // #317 Y9 (kit D-03): an unknown address costs a bcrypt comparison too, so the
  // answer's timing does not tell a registered address from an unknown one.
  it("compares the password against a dummy hash when the user is not found", async () => {
    const { sut, repo, hasher } = build();
    repo.findByEmail.mockResolvedValue(null);
    hasher.hash.mockResolvedValue("$2b$10$dummy");
    hasher.compare.mockResolvedValue(false);

    await sut
      .execute({ email: "missing@example.com", password: "Password123!" })
      .catch(() => undefined);
    await sut
      .execute({ email: "other@example.com", password: "Other123!" })
      .catch(() => undefined);

    expect(hasher.compare).toHaveBeenNthCalledWith(
      1,
      "Password123!",
      "$2b$10$dummy",
    );
    expect(hasher.compare).toHaveBeenCalledTimes(2);
    // Made once, then reused.
    expect(hasher.hash).toHaveBeenCalledTimes(1);
  });

  // #317 review L2: the dummy hash failing must not answer an unknown address
  // differently from a wrong password.
  it("still refuses an unknown address when the dummy hash fails", async () => {
    const { sut, repo, hasher } = build();
    repo.findByEmail.mockResolvedValue(null);
    hasher.hash.mockRejectedValue(new Error("genSalt failed"));

    await expect(
      sut.execute({ email: "missing@example.com", password: "x" }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("refuses an unknown address even if the dummy comparison matched", async () => {
    const { sut, repo, hasher } = build();
    repo.findByEmail.mockResolvedValue(null);
    hasher.hash.mockResolvedValue("$2b$10$dummy");
    hasher.compare.mockResolvedValue(true);

    await expect(
      sut.execute({ email: "missing@example.com", password: "x" }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("throws, and clears nothing, when password mismatch", async () => {
    const { sut, repo, hasher, attempts } = build();
    repo.findByEmail.mockResolvedValue(makeUser());
    hasher.compare.mockResolvedValue(false);

    await expect(
      sut.execute({ email: "user@example.com", password: "WrongPassword" }),
    ).rejects.toMatchObject({
      kind: "unauthorized",
      message: "Invalid email or password",
    });
    expect(attempts.reset).not.toHaveBeenCalled();
  });

  // The attempt was reserved at the edge; a right password must not stay counted
  // because something after it failed, or a user with no membership would lock
  // themselves out without a wrong guess.
  it("throws 403 when user has no active membership, having cleared the count", async () => {
    const { sut, repo, hasher, membershipRepo, attempts } = build();
    repo.findByEmail.mockResolvedValue(makeUser());
    hasher.compare.mockResolvedValue(true);
    membershipRepo.findDefaultByUser.mockResolvedValue(null);

    await expect(
      sut.execute({ email: "user@example.com", password: "Password123!" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    expect(attempts.reset).toHaveBeenCalledWith("user@example.com");
  });

  it("clears the count before a session that fails to issue", async () => {
    const { sut, repo, hasher, membershipRepo, refreshTokenRepo, attempts } =
      build();
    repo.findByEmail.mockResolvedValue(makeUser());
    hasher.compare.mockResolvedValue(true);
    membershipRepo.findDefaultByUser.mockResolvedValue(makeMembership());
    refreshTokenRepo.save.mockRejectedValue(new Error("db down"));

    await expect(
      sut.execute({ email: "user@example.com", password: "Password123!" }),
    ).rejects.toThrow("db down");
    expect(attempts.reset).toHaveBeenCalledWith("user@example.com");
  });
});
