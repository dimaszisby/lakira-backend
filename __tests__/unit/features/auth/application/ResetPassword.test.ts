import { LinkTokenCrypto } from "@/features/shared/auth/infrastructure/providers/LinkTokenCrypto.js";
import crypto from "node:crypto";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";
import { jest } from "@jest/globals";
import { ResetPassword } from "@/features/auth/application/use-cases/ResetPassword.js";
import { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { PasswordResetTokenRepository } from "@/features/auth/domain/repositories/PasswordResetTokenRepository.js";
import { PasswordHasher } from "@/features/auth/application/ports/PasswordHasher.js";
import { RefreshTokenRepository } from "@/features/auth/domain/repositories/RefreshTokenRepository.js";
import { EmailChangeTokenRepository } from "@/features/auth/domain/repositories/EmailChangeTokenRepository.js";
import { ScheduleAccountNotice } from "@/features/auth/application/use-cases/ScheduleAccountNotice.js";
import type { LoginAttemptsPort } from "@/features/auth/application/ports/LoginAttemptsPort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import logger from "@/utils/logger.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { PasswordResetToken } from "@/features/auth/domain/entities/PasswordResetToken.js";

const FROZEN_NOW = new Date("2026-04-24T10:00:00.000Z");
const RAW_TOKEN = "raw-token-value";
const TOKEN_HASH = crypto.createHash("sha256").update(RAW_TOKEN).digest("hex");

const makeUser = () =>
  AuthUser.fromPersistence({
    id: "user-1",
    email: "user@example.com",
    username: "tester",
    passwordHash: "old-hash",
    isPublicProfile: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const makeToken = (
  overrides: Partial<{
    expiresAt: Date;
    usedAt: Date | null;
    userId: string;
  }> = {},
) =>
  PasswordResetToken.fromPersistence({
    id: "token-1",
    userId: overrides.userId ?? "user-1",
    tokenHash: TOKEN_HASH,
    expiresAt:
      overrides.expiresAt ?? new Date(FROZEN_NOW.getTime() + 5 * 60 * 1000),
    usedAt: overrides.usedAt ?? null,
    createdAt: FROZEN_NOW,
  });

const build = () => {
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
  const tokenRepo: jest.Mocked<PasswordResetTokenRepository> = {
    findByTokenHash: jest.fn(),
    create: jest.fn(),
    spendVoidingOthers: jest.fn(),
    invalidateAllForUser: jest.fn(),
  };
  const hasher: jest.Mocked<PasswordHasher> = {
    hash: jest.fn(),
    compare: jest.fn(),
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
  const tx = {
    runInTransaction: jest.fn().mockImplementation((fn: any) => fn("fake-tx")),
  } as unknown as jest.Mocked<TransactionPort>;
  const emailChangeTokenRepo: jest.Mocked<EmailChangeTokenRepository> = {
    create: jest.fn(),
    supersedeAllForUser: jest.fn(),
    findById: jest.fn(),
    setTokenHash: jest.fn(),
    findByTokenHash: jest.fn(),
    spend: jest.fn(),
  };
  const notices = {
    execute: jest.fn<ScheduleAccountNotice["execute"]>(),
  } as unknown as jest.Mocked<ScheduleAccountNotice>;
  const attempts: jest.Mocked<LoginAttemptsPort> = {
    reserve: jest.fn(),
    reset: jest.fn(),
  };
  tokenRepo.spendVoidingOthers.mockResolvedValue(true);
  const sut = new ResetPassword(
    userRepo,
    tokenRepo,
    hasher,
    refreshTokenRepo,
    tx,
    emailChangeTokenRepo,
    notices,
    linkTokens,
    attempts,
    { now: () => FROZEN_NOW },
  );
  return {
    sut,
    userRepo,
    tokenRepo,
    hasher,
    refreshTokenRepo,
    tx,
    emailChangeTokenRepo,
    notices,
    attempts,
  };
};

const VALID_INPUT = {
  token: RAW_TOKEN,
  password: "NewPassword123!",
  passwordConfirmation: "NewPassword123!",
};

const linkTokens = new LinkTokenCrypto();

describe("ResetPassword use case", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  // ADR-0148: the guesses counted before a reset were at the password it replaced.
  it("clears the address's sign-in lockout, after the reset commits", async () => {
    const { sut, userRepo, tokenRepo, hasher, tx, attempts } = build();
    userRepo.findById.mockResolvedValue(makeUser());
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    hasher.hash.mockResolvedValue("new-hash");
    let committed = false;
    tx.runInTransaction.mockImplementation(async (fn: any) => {
      const result = await fn("fake-tx");
      committed = true;
      return result;
    });
    attempts.reset.mockImplementation(async () => {
      expect(committed).toBe(true);
    });

    await sut.execute(VALID_INPUT);

    expect(attempts.reset).toHaveBeenCalledTimes(1);
    expect(attempts.reset).toHaveBeenCalledWith("user@example.com");
  });

  it("leaves the lockout alone when the reset is refused", async () => {
    const { sut, userRepo, tokenRepo, hasher, attempts } = build();
    userRepo.findById.mockResolvedValue(makeUser());
    hasher.hash.mockResolvedValue("new-hash");
    tokenRepo.findByTokenHash.mockResolvedValue(null);
    await expect(sut.execute(VALID_INPUT)).rejects.toBeInstanceOf(
      ValidationError,
    );

    // Found live, then spent by another reset before this one could.
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    tokenRepo.spendVoidingOthers.mockResolvedValue(false);
    await expect(sut.execute(VALID_INPUT)).rejects.toBeInstanceOf(
      ValidationError,
    );

    expect(attempts.reset).not.toHaveBeenCalled();
  });

  it("hashes new password, updates user, and marks token used on happy path", async () => {
    const { sut, userRepo, tokenRepo, hasher } = build();
    const user = makeUser();
    userRepo.findById.mockResolvedValue(user);
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    hasher.hash.mockResolvedValue("new-hash");
    userRepo.save.mockResolvedValue(user);

    await sut.execute(VALID_INPUT);

    expect(tokenRepo.findByTokenHash).toHaveBeenCalledWith(TOKEN_HASH);
    expect(hasher.hash).toHaveBeenCalledWith("NewPassword123!");
    expect(userRepo.save).toHaveBeenCalledWith(user, "fake-tx");
    expect(user.passwordHash).toBe("new-hash");
    expect(tokenRepo.spendVoidingOthers).toHaveBeenCalledWith(
      "token-1",
      "user-1",
      FROZEN_NOW,
      "fake-tx",
    );
  });

  it("ends every session of the user in the transaction that saves the password (ADR-0097)", async () => {
    const {
      sut,
      userRepo,
      tokenRepo,
      hasher,
      refreshTokenRepo,
      tx,
      emailChangeTokenRepo,
      notices,
    } = build();
    const info = jest.spyOn(logger, "info").mockImplementation(() => logger);
    const user = makeUser();
    userRepo.findById.mockResolvedValue(user);
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    hasher.hash.mockResolvedValue("new-hash");
    const writes: string[] = [];
    emailChangeTokenRepo.supersedeAllForUser.mockImplementation(async () => {
      writes.push("supersedeEmailChanges");
    });
    notices.execute.mockImplementation(async () => {
      writes.push("notice");
    });
    userRepo.save.mockImplementation(async () => {
      writes.push("save");
      return user;
    });
    refreshTokenRepo.revokeAllForUser.mockImplementation(async () => {
      writes.push("revokeAllForUser");
    });
    tokenRepo.spendVoidingOthers.mockImplementation(async () => {
      writes.push("spend");
      return true;
    });

    await sut.execute(VALID_INPUT);

    expect(tx.runInTransaction).toHaveBeenCalledTimes(1);
    expect(refreshTokenRepo.revokeAllForUser).toHaveBeenCalledWith(
      "user-1",
      FROZEN_NOW,
      "fake-tx",
    );
    // A pending email change is cancelled first (credential-changes D-09),
    // sessions end before the user row is written, as ChangePassword orders
    // them, and the notice goes out after the commit (AC-10). The spend voids
    // the user's other reset links in the same statement (#373 Z3).
    expect(writes).toEqual([
      "supersedeEmailChanges",
      "revokeAllForUser",
      "save",
      "spend",
      "notice",
    ]);
    expect(tokenRepo.spendVoidingOthers).toHaveBeenCalledWith(
      "token-1",
      "user-1",
      FROZEN_NOW,
      "fake-tx",
    );
    expect(emailChangeTokenRepo.supersedeAllForUser).toHaveBeenCalledWith(
      "user-1",
      FROZEN_NOW,
      "fake-tx",
    );
    expect(notices.execute).toHaveBeenCalledWith({
      userId: "user-1",
      notice: "password_changed",
    });
    expect(info).toHaveBeenCalledWith("auth.sessions.revoked", {
      userId: "user-1",
      reason: "password_reset",
    });
    info.mockRestore();
  });

  it("hashes before the transaction opens, so no connection waits on bcrypt", async () => {
    const { sut, userRepo, tokenRepo, hasher, tx } = build();
    userRepo.findById.mockResolvedValue(makeUser());
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    hasher.hash.mockResolvedValue("new-hash");

    await sut.execute(VALID_INPUT);

    expect(hasher.hash.mock.invocationCallOrder[0]).toBeLessThan(
      tx.runInTransaction.mock.invocationCallOrder[0],
    );
  });

  it("rejects when a write in the transaction fails, so the reset is not reported done", async () => {
    const { sut, userRepo, tokenRepo, hasher, refreshTokenRepo } = build();
    userRepo.findById.mockResolvedValue(makeUser());
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    hasher.hash.mockResolvedValue("new-hash");
    refreshTokenRepo.revokeAllForUser.mockRejectedValue(new Error("db down"));

    await expect(sut.execute(VALID_INPUT)).rejects.toThrow("db down");
    expect(userRepo.save).not.toHaveBeenCalled();
    expect(tokenRepo.spendVoidingOthers).not.toHaveBeenCalled();
  });

  // #351, credential-changes D-11: a racing reset, or a confirmed email change
  // that revoked the link, leaves nothing to spend.
  it("rolls back with the generic 400 when the token was spent meanwhile, and sends no notice", async () => {
    const { sut, userRepo, tokenRepo, hasher, notices } = build();
    userRepo.findById.mockResolvedValue(makeUser());
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    hasher.hash.mockResolvedValue("new-hash");
    tokenRepo.spendVoidingOthers.mockResolvedValue(false);

    await expect(sut.execute(VALID_INPUT)).rejects.toThrow(
      "Invalid or expired reset token",
    );
    expect(notices.execute).not.toHaveBeenCalled();
  });

  it("throws when password and confirmation mismatch", async () => {
    const { sut, tokenRepo } = build();

    await expect(
      sut.execute({
        token: RAW_TOKEN,
        password: "a",
        passwordConfirmation: "b",
      }),
    ).rejects.toMatchObject({
      message: "Passwords do not match",
      kind: "validation",
    });
    expect(tokenRepo.findByTokenHash).not.toHaveBeenCalled();
  });

  it.each([
    [
      "unknown token",
      (tokenRepo: jest.Mocked<PasswordResetTokenRepository>) => {
        tokenRepo.findByTokenHash.mockResolvedValue(null);
      },
    ],
    [
      "used token",
      (tokenRepo: jest.Mocked<PasswordResetTokenRepository>) => {
        tokenRepo.findByTokenHash.mockResolvedValue(
          makeToken({ usedAt: new Date(FROZEN_NOW.getTime() - 60 * 1000) }),
        );
      },
    ],
    [
      "expired token",
      (tokenRepo: jest.Mocked<PasswordResetTokenRepository>) => {
        tokenRepo.findByTokenHash.mockResolvedValue(
          makeToken({
            expiresAt: new Date(FROZEN_NOW.getTime() - 60 * 1000),
          }),
        );
      },
    ],
  ])(
    "throws generic 'Invalid or expired reset token' for %s",
    async (_label, setup) => {
      const { sut, tokenRepo, refreshTokenRepo, tx } = build();
      setup(tokenRepo);

      await expect(sut.execute(VALID_INPUT)).rejects.toMatchObject({
        message: "Invalid or expired reset token",
        kind: "validation",
      });
      // A token that cannot reset the password ends no session either.
      expect(tx.runInTransaction).not.toHaveBeenCalled();
      expect(refreshTokenRepo.revokeAllForUser).not.toHaveBeenCalled();
    },
  );

  it("collapses missing user to the same generic error (no info leak)", async () => {
    const { sut, userRepo, tokenRepo } = build();
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    userRepo.findById.mockResolvedValue(null);

    await expect(
      sut.execute({
        token: RAW_TOKEN,
        password: "NewPassword123!",
        passwordConfirmation: "NewPassword123!",
      }),
    ).rejects.toMatchObject({
      message: "Invalid or expired reset token",
      kind: "validation",
    });
  });

  it("rejects with a ValidationError", async () => {
    const { sut } = build();

    await expect(
      sut.execute({
        token: RAW_TOKEN,
        password: "a",
        passwordConfirmation: "b",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
