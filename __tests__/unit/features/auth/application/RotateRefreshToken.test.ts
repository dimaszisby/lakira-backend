import { jest } from "@jest/globals";
import { UnauthorizedError } from "@/shared/domain/errors/DomainError.js";
import { RotateRefreshToken } from "@/features/auth/application/use-cases/RotateRefreshToken.js";
import { IssueRefreshToken } from "@/features/auth/application/use-cases/IssueRefreshToken.js";
import { RefreshTokenRepository } from "@/features/auth/domain/repositories/RefreshTokenRepository.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import { TokenProvider } from "@/features/auth/application/ports/TokenProvider.js";
import { TokenHasher } from "@/features/auth/application/ports/TokenHasher.js";
import { RefreshToken } from "@/features/auth/domain/entities/RefreshToken.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { Membership } from "@/features/auth/domain/entities/Membership.js";
import crypto from "node:crypto";
import logger from "@/utils/logger.js";

const RAW_TOKEN = "test-raw-token-base64url";
const TOKEN_HASH = crypto.createHash("sha256").update(RAW_TOKEN).digest("hex");

const LIMITS = { unusedDays: 14, totalDays: 30 };
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

const makeRefreshToken = (
  overrides: Partial<Parameters<typeof RefreshToken.fromPersistence>[0]> = {},
) =>
  RefreshToken.fromPersistence({
    id: "rt-1",
    userId: "user-1",
    organizationId: "org-1",
    familyId: "fam-1",
    tokenHash: TOKEN_HASH,
    issuedAt: daysAgo(1),
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    revokedAt: null,
    replacedById: null,
    userAgent: null,
    ip: null,
    ...overrides,
  });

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
  const refreshTokenRepo: jest.Mocked<RefreshTokenRepository> = {
    save: jest
      .fn<RefreshTokenRepository["save"]>()
      .mockResolvedValue(undefined),
    findByTokenHash: jest.fn(),
    findByTokenHashForUpdate: jest.fn(),
    familyStartedAt: jest
      .fn<RefreshTokenRepository["familyStartedAt"]>()
      .mockResolvedValue(daysAgo(1)),
    revokeFamily: jest
      .fn<RefreshTokenRepository["revokeFamily"]>()
      .mockResolvedValue(undefined),
    revokeAllForUser: jest.fn(),
    familiesStartedAt: jest.fn(),
    findLiveByUser: jest.fn(),
    findOpenFamilyIds: jest.fn(),
    isFamilyOpen: jest.fn(),
  };
  const tx = {
    runInTransaction: jest.fn().mockImplementation((fn: any) => fn("fake-tx")),
  } as unknown as jest.Mocked<TransactionPort>;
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
  const membershipRepo: jest.Mocked<MembershipRepository> = {
    findById: jest.fn(),
    findByUserAndOrg: jest.fn(),
    findDefaultByUser: jest.fn(),
    findActivePageByUser: jest.fn(),
    findPageByOrganization: jest.fn(),
    findActiveByUsers: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    findOwnersForUpdate: jest.fn(),
    delete: jest.fn(),
  };
  const tokenProvider: jest.Mocked<TokenProvider> = {
    sign: jest.fn<TokenProvider["sign"]>().mockReturnValue("new-access-jwt"),
    verify: jest.fn(),
  };
  const tokenHasher: jest.Mocked<TokenHasher> = {
    generate: jest
      .fn<TokenHasher["generate"]>()
      .mockReturnValue("new-raw-token"),
    hash: jest
      .fn<TokenHasher["hash"]>()
      .mockImplementation((raw) =>
        crypto.createHash("sha256").update(raw).digest("hex"),
      ),
  };
  const issueRefreshToken = new IssueRefreshToken(
    refreshTokenRepo,
    tokenHasher,
    LIMITS,
  );
  const sut = new RotateRefreshToken(
    refreshTokenRepo,
    userRepo,
    membershipRepo,
    tokenProvider,
    tokenHasher,
    issueRefreshToken,
    tx,
    LIMITS,
  );
  return { sut, refreshTokenRepo, userRepo, membershipRepo, tokenProvider };
};

describe("RotateRefreshToken use case", () => {
  beforeEach(() => jest.resetAllMocks());

  it("rotates a valid refresh token and returns new tokens", async () => {
    const { sut, refreshTokenRepo, userRepo, membershipRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken(),
    );
    userRepo.findById.mockResolvedValue(makeUser());
    membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());

    const result = await sut.execute({ rawToken: RAW_TOKEN });

    expect(result.accessToken).toBe("new-access-jwt");
    expect(result.rawRefreshToken).toBeDefined();
    expect(refreshTokenRepo.save).toHaveBeenCalledTimes(2);
  });

  // ADR-0109 (#387): a token saved after a password change's revocation carries the
  // old version, and ends at its first refresh as a revoked one does.
  it("refuses a token issued under an older password version, ending its family", async () => {
    const { sut, refreshTokenRepo, userRepo } = build();
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ passwordVersion: 1 }),
    );
    userRepo.findById.mockResolvedValue(makeUser(2));

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toMatchObject({
      kind: "unauthorized",
    });

    expect(refreshTokenRepo.revokeFamily).toHaveBeenCalledWith(
      "fam-1",
      "fake-tx",
    );
    expect(refreshTokenRepo.save).not.toHaveBeenCalled();
    // What Z1 looked like: logged apart from an ordinary ended session, ids only.
    expect(warn).toHaveBeenCalledWith("auth.refresh.stale_password_version", {
      userId: "user-1",
      familyId: "fam-1",
    });
    warn.mockRestore();
  });

  it("carries the version through a rotation, into both tokens", async () => {
    const { sut, refreshTokenRepo, userRepo, membershipRepo, tokenProvider } =
      build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ passwordVersion: 2 }),
    );
    userRepo.findById.mockResolvedValue(makeUser(2));
    membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());

    await sut.execute({ rawToken: RAW_TOKEN });

    const issued = refreshTokenRepo.save.mock.calls[0][0];
    expect(issued.passwordVersion).toBe(2);
    expect(tokenProvider.sign).toHaveBeenCalledWith(
      expect.objectContaining({ pv: 2, sid: "fam-1" }),
    );
  });

  it("throws 401 when token hash not found", async () => {
    const { sut, refreshTokenRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(null);

    await expect(sut.execute({ rawToken: "unknown" })).rejects.toMatchObject({
      kind: "unauthorized",
    });
  });

  it("revokes entire family on reuse detection", async () => {
    const { sut, refreshTokenRepo } = build();
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
    // Rotated away earlier: presenting it again is the theft signal.
    const rotated = makeRefreshToken({
      revokedAt: new Date(),
      replacedById: "rt-2",
    });
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(rotated);

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toMatchObject({
      kind: "unauthorized",
    });

    expect(refreshTokenRepo.revokeFamily).toHaveBeenCalledWith(
      "fam-1",
      "fake-tx",
    );
    expect(warn).toHaveBeenCalledWith(
      "auth.refresh.reuse_detected",
      expect.objectContaining({ familyId: "fam-1" }),
    );
    warn.mockRestore();
  });

  it("reports reuse even when ending the family fails (ADR-0124)", async () => {
    const { sut, refreshTokenRepo } = build();
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ revokedAt: new Date(), replacedById: "rt-2" }),
    );
    refreshTokenRepo.revokeFamily.mockRejectedValue(new Error("db down"));

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toThrow(
      "db down",
    );

    expect(warn).toHaveBeenCalledWith(
      "auth.refresh.reuse_detected",
      expect.objectContaining({ familyId: "fam-1" }),
    );
    warn.mockRestore();
  });

  // #317 Y3 (kit D-02): the reuse line names the client as the limiters key
  // it, IPv6 by its /64, and never logs the user agent.
  it("names the client by its limiter key on reuse, without the user agent", async () => {
    const { sut, refreshTokenRepo } = build();
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ revokedAt: new Date(), replacedById: "rt-2" }),
    );

    await expect(
      sut.execute({
        rawToken: RAW_TOKEN,
        ip: "2001:db8:0:0:1:2:3:4",
        userAgent: "probe-agent/9.9",
      }),
    ).rejects.toMatchObject({ kind: "unauthorized" });

    expect(warn).toHaveBeenCalledWith("auth.refresh.reuse_detected", {
      userId: "user-1",
      familyId: "fam-1",
      client: "2001:db8:0:0::/64",
    });
    warn.mockRestore();
  });

  it("answers 401 for a token revoked where it stood, without reporting reuse (ADR-0097)", async () => {
    const { sut, refreshTokenRepo } = build();
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
    const info = jest.spyOn(logger, "info").mockImplementation(() => logger);
    // Never rotated, then revoked: logout, or every session ended by a
    // password reset or change.
    const ended = makeRefreshToken({
      revokedAt: new Date(),
      replacedById: null,
    });
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(ended);

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toMatchObject({
      kind: "unauthorized",
    });

    expect(warn).not.toHaveBeenCalledWith(
      "auth.refresh.reuse_detected",
      expect.anything(),
    );
    expect(info).toHaveBeenCalledWith("auth.refresh.session_ended", {
      userId: "user-1",
      familyId: "fam-1",
    });
    expect(refreshTokenRepo.revokeFamily).toHaveBeenCalledWith(
      "fam-1",
      "fake-tx",
    );
    warn.mockRestore();
    info.mockRestore();
  });

  it("revokes family and throws 401 when token is expired", async () => {
    const { sut, refreshTokenRepo } = build();
    const expired = makeRefreshToken({
      expiresAt: new Date("2020-01-01"),
    });
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(expired);

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toMatchObject({
      kind: "unauthorized",
    });

    expect(refreshTokenRepo.revokeFamily).toHaveBeenCalledWith(
      "fam-1",
      "fake-tx",
    );
  });

  // ADR-0130: refused as an expired token is, whatever end the row was stored with.
  it.each([
    ["unused for 14 days", daysAgo(14), daysAgo(14)],
    ["signed in to 30 days ago, and just used", daysAgo(0), daysAgo(30)],
  ])("ends a session %s", async (_label, issuedAt, startedAt) => {
    const { sut, refreshTokenRepo, userRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ issuedAt }),
    );
    refreshTokenRepo.familyStartedAt.mockResolvedValue(startedAt);

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toMatchObject({
      kind: "unauthorized",
      message: "Unauthorized: Invalid refresh token",
    });

    // Read under the lock the rotation holds, on its connection.
    expect(refreshTokenRepo.familyStartedAt).toHaveBeenCalledWith(
      "fam-1",
      "fake-tx",
    );
    expect(refreshTokenRepo.revokeFamily).toHaveBeenCalledWith(
      "fam-1",
      "fake-tx",
    );
    expect(refreshTokenRepo.save).not.toHaveBeenCalled();
    expect(userRepo.findById).not.toHaveBeenCalled();
  });

  it.each([
    ["a refresh", {}],
    ["a switch", { organizationId: "org-1", expectedUserId: "user-1" }],
  ])(
    "keeps the session's end through %s, and returns it",
    async (_l, extra) => {
      const { sut, refreshTokenRepo, userRepo, membershipRepo } = build();
      const startedAt = daysAgo(29);
      refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
        makeRefreshToken(),
      );
      refreshTokenRepo.familyStartedAt.mockResolvedValue(startedAt);
      userRepo.findById.mockResolvedValue(makeUser());
      membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());

      const result = await sut.execute({ rawToken: RAW_TOKEN, ...extra });

      const issued = refreshTokenRepo.save.mock.calls[0]![0];
      expect(issued.familyId).toBe("fam-1");
      expect(issued.expiresAt.getTime()).toBe(
        startedAt.getTime() + 30 * DAY_MS,
      );
      expect(result.refreshExpiresAt).toEqual(issued.expiresAt);
    },
  );

  it("throws 401 when user not found", async () => {
    const { sut, refreshTokenRepo, userRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken(),
    );
    userRepo.findById.mockResolvedValue(null);

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("throws 401 when org membership is inactive", async () => {
    const { sut, refreshTokenRepo, userRepo, membershipRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ organizationId: "org-1" }),
    );
    userRepo.findById.mockResolvedValue(makeUser());
    membershipRepo.findByUserAndOrg.mockResolvedValue(null);

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toMatchObject({
      kind: "unauthorized",
    });
  });

  it("throws 401 when legacy token has no default membership", async () => {
    const { sut, refreshTokenRepo, userRepo, membershipRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ organizationId: null }),
    );
    userRepo.findById.mockResolvedValue(makeUser());
    membershipRepo.findDefaultByUser.mockResolvedValue(null);

    await expect(sut.execute({ rawToken: RAW_TOKEN })).rejects.toMatchObject({
      kind: "unauthorized",
    });
  });
});

// ADR-0120 (K3): an organization switch rotates the caller's own refresh token into the
// target organization, bound to the user its access token names.
describe("RotateRefreshToken for an organization switch", () => {
  beforeEach(() => jest.resetAllMocks());

  it("issues the new token in the target organization, in the same family", async () => {
    const { sut, refreshTokenRepo, userRepo, membershipRepo, tokenProvider } =
      build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ passwordVersion: 2 }),
    );
    userRepo.findById.mockResolvedValue(makeUser(2));
    membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());

    await sut.execute({
      rawToken: RAW_TOKEN,
      organizationId: "org-2",
      expectedUserId: "user-1",
    });

    expect(membershipRepo.findByUserAndOrg).toHaveBeenCalledWith(
      "user-1",
      "org-2",
      expect.anything(), // the rotation's own transaction
    );
    const issued = refreshTokenRepo.save.mock.calls[0][0];
    expect(issued.organizationId).toBe("org-2");
    expect(issued.familyId).toBe("fam-1");
    expect(issued.passwordVersion).toBe(2);
    expect(tokenProvider.sign).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-2",
        pv: 2,
        // The same session, moved (ADR-0148).
        sid: "fam-1",
      }),
    );
  });

  it("refuses a token of another user, and revokes nothing", async () => {
    const { sut, refreshTokenRepo, userRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ userId: "user-2" }),
    );

    await expect(
      sut.execute({
        rawToken: RAW_TOKEN,
        organizationId: "org-2",
        expectedUserId: "user-1",
      }),
    ).rejects.toMatchObject({ kind: "unauthorized" });

    expect(refreshTokenRepo.revokeFamily).not.toHaveBeenCalled();
    expect(refreshTokenRepo.save).not.toHaveBeenCalled();
    expect(userRepo.findById).not.toHaveBeenCalled();
  });

  it("refuses a token of another user even when it was already rotated away", async () => {
    const { sut, refreshTokenRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({
        userId: "user-2",
        revokedAt: new Date(),
        replacedById: "rt-2",
      }),
    );

    await expect(
      sut.execute({ rawToken: RAW_TOKEN, expectedUserId: "user-1" }),
    ).rejects.toMatchObject({ kind: "unauthorized" });

    // Not that family's reuse: the caller is someone else.
    expect(refreshTokenRepo.revokeFamily).not.toHaveBeenCalled();
  });

  it("treats a rotated-away token of the caller as reuse, ending its family", async () => {
    const { sut, refreshTokenRepo } = build();
    jest.spyOn(logger, "warn").mockImplementation(() => logger);
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken({ revokedAt: new Date(), replacedById: "rt-2" }),
    );

    await expect(
      sut.execute({
        rawToken: RAW_TOKEN,
        organizationId: "org-2",
        expectedUserId: "user-1",
      }),
    ).rejects.toMatchObject({ kind: "unauthorized" });

    expect(refreshTokenRepo.revokeFamily).toHaveBeenCalledWith(
      "fam-1",
      "fake-tx",
    );
  });

  it("answers 401 when the membership in the target ended meanwhile", async () => {
    const { sut, refreshTokenRepo, userRepo, membershipRepo } = build();
    refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
      makeRefreshToken(),
    );
    userRepo.findById.mockResolvedValue(makeUser());
    membershipRepo.findByUserAndOrg.mockResolvedValue(null);

    await expect(
      sut.execute({
        rawToken: RAW_TOKEN,
        organizationId: "org-2",
        expectedUserId: "user-1",
      }),
    ).rejects.toMatchObject({ kind: "unauthorized" });

    expect(refreshTokenRepo.save).not.toHaveBeenCalled();
  });

  // ADR-0155: what ends a session's stay where it is runs inside the rotation.
  describe("with a step that moves the session out", () => {
    const moving = () => {
      const built = build();
      built.refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
        makeRefreshToken(),
      );
      built.userRepo.findById.mockResolvedValue(makeUser());
      built.membershipRepo.findByUserAndOrg.mockResolvedValue(makeMembership());
      return built;
    };

    it("runs it in the rotation's transaction, and issues the token where it says", async () => {
      const { sut, refreshTokenRepo, membershipRepo, tokenProvider } = moving();
      const moveOut = jest.fn(async () => "org-next");

      await sut.execute({ rawToken: RAW_TOKEN, moveOut });

      expect(moveOut).toHaveBeenCalledTimes(1);
      expect(moveOut).toHaveBeenCalledWith("fake-tx");
      expect(membershipRepo.findByUserAndOrg).toHaveBeenCalledWith(
        "user-1",
        "org-next",
        "fake-tx",
      );
      const issued = refreshTokenRepo.save.mock.calls[0]![0];
      expect(issued.organizationId).toBe("org-next");
      expect(issued.familyId).toBe("fam-1");
      expect(tokenProvider.sign).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: "org-next" }),
      );
      // The family's lock comes first, then whatever the step locks (ADR-0124).
      expect(
        refreshTokenRepo.findByTokenHashForUpdate.mock.invocationCallOrder[0],
      ).toBeLessThan(moveOut.mock.invocationCallOrder[0]!);
    });

    it("says in the log that the session left", async () => {
      const { sut } = moving();
      const info = jest.spyOn(logger, "info").mockReturnValue(logger);

      await sut.execute({ rawToken: RAW_TOKEN, moveOut: async () => "org-2" });

      expect(info).toHaveBeenCalledWith(
        "auth.refresh.success",
        expect.objectContaining({ organizationId: "org-2", via: "leave" }),
      );
    });

    it("issues and saves nothing when the step refuses", async () => {
      const { sut, refreshTokenRepo } = moving();
      const refused = new Error("the last owner");

      await expect(
        sut.execute({
          rawToken: RAW_TOKEN,
          moveOut: async () => {
            throw refused;
          },
        }),
      ).rejects.toBe(refused);
      expect(refreshTokenRepo.save).not.toHaveBeenCalled();
      expect(refreshTokenRepo.revokeFamily).not.toHaveBeenCalled();
    });

    it.each([
      ["one that ended", { revokedAt: new Date() }, {}],
      ["one that expired", { expiresAt: daysAgo(1) }, {}],
      ["one from before a password change", { passwordVersion: 1 }, {}],
      ["someone else's", {}, { expectedUserId: "user-2" }],
    ])(
      "never runs it for a session it refuses: %s",
      async (_case, of, input) => {
        const { sut, refreshTokenRepo } = moving();
        refreshTokenRepo.findByTokenHashForUpdate.mockResolvedValue(
          makeRefreshToken(of),
        );
        const moveOut = jest.fn(async () => "org-next");

        await expect(
          sut.execute({ rawToken: RAW_TOKEN, moveOut, ...input }),
        ).rejects.toBeInstanceOf(UnauthorizedError);
        expect(moveOut).not.toHaveBeenCalled();
      },
    );
  });
});
