import { LinkTokenCrypto } from "@/features/shared/auth/infrastructure/providers/LinkTokenCrypto.js";
import crypto from "node:crypto";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";
import { jest } from "@jest/globals";
import { VerifyEmail } from "@/features/auth/application/use-cases/VerifyEmail.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { EmailVerificationTokenRepository } from "@/features/auth/domain/repositories/EmailVerificationTokenRepository.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { EmailVerificationToken } from "@/features/auth/domain/entities/EmailVerificationToken.js";

const FROZEN_NOW = new Date("2026-05-08T10:00:00.000Z");
const RAW_TOKEN = "raw-token-value";
const TOKEN_HASH = crypto.createHash("sha256").update(RAW_TOKEN).digest("hex");

const makeUser = () =>
  AuthUser.fromPersistence({
    id: "user-1",
    email: "user@example.com",
    username: "tester",
    passwordHash: "hash",
    isPublicProfile: true,
    emailVerifiedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const makeToken = (
  overrides: Partial<{ expiresAt: Date; usedAt: Date | null }> = {},
) =>
  EmailVerificationToken.fromPersistence({
    id: "token-1",
    userId: "user-1",
    tokenHash: TOKEN_HASH,
    expiresAt:
      overrides.expiresAt ??
      new Date(FROZEN_NOW.getTime() + 24 * 60 * 60 * 1000),
    usedAt: overrides.usedAt !== undefined ? overrides.usedAt : null,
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
  const tokenRepo: jest.Mocked<EmailVerificationTokenRepository> = {
    save: jest.fn(),
    findByTokenHash: jest.fn(),
    revokeAllForUser: jest.fn(),
    spend: jest.fn(),
  };
  const tx = {
    runInTransaction: jest.fn().mockImplementation((fn: any) => fn("fake-tx")),
  } as unknown as jest.Mocked<TransactionPort>;
  const sut = new VerifyEmail(userRepo, tokenRepo, tx, linkTokens, {
    now: () => FROZEN_NOW,
  });
  return { sut, userRepo, tokenRepo, tx };
};

const linkTokens = new LinkTokenCrypto();

describe("VerifyEmail use case", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("saves the verified user, then spends the link, in one transaction", async () => {
    const { sut, userRepo, tokenRepo, tx } = build();
    const user = makeUser();
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    userRepo.findById.mockResolvedValue(user);
    userRepo.save.mockResolvedValue(user);
    tokenRepo.spend.mockResolvedValue(true);

    await sut.execute({ token: RAW_TOKEN });

    expect(tokenRepo.findByTokenHash).toHaveBeenCalledWith(TOKEN_HASH);
    expect(userRepo.findById).toHaveBeenCalledWith("user-1");
    expect(user.emailVerifiedAt).toEqual(FROZEN_NOW);
    expect(tx.runInTransaction).toHaveBeenCalledTimes(1);
    expect(userRepo.save).toHaveBeenCalledWith(user, "fake-tx");
    expect(tokenRepo.spend).toHaveBeenCalledWith(
      "token-1",
      FROZEN_NOW,
      "fake-tx",
    );
    expect(userRepo.save.mock.invocationCallOrder[0]).toBeLessThan(
      tokenRepo.spend.mock.invocationCallOrder[0],
    );
  });

  // #373 Z2: a racing verification spent the link, or a confirmed email change
  // revoked it, after the lookup. The throw rolls the save back.
  it("throws generic 400 when the spend finds nothing", async () => {
    const { sut, userRepo, tokenRepo } = build();
    const user = makeUser();
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    userRepo.findById.mockResolvedValue(user);
    userRepo.save.mockResolvedValue(user);
    tokenRepo.spend.mockResolvedValue(false);

    await expect(sut.execute({ token: RAW_TOKEN })).rejects.toMatchObject({
      message: "Verification link is invalid or has expired.",
      kind: "validation",
    });
  });

  it.each([
    [
      "unknown token",
      (tokenRepo: jest.Mocked<EmailVerificationTokenRepository>) => {
        tokenRepo.findByTokenHash.mockResolvedValue(null);
      },
    ],
    [
      "used token",
      (tokenRepo: jest.Mocked<EmailVerificationTokenRepository>) => {
        tokenRepo.findByTokenHash.mockResolvedValue(
          makeToken({ usedAt: new Date(FROZEN_NOW.getTime() - 1000) }),
        );
      },
    ],
    [
      "expired token",
      (tokenRepo: jest.Mocked<EmailVerificationTokenRepository>) => {
        tokenRepo.findByTokenHash.mockResolvedValue(
          makeToken({
            expiresAt: new Date(FROZEN_NOW.getTime() - 1000),
          }),
        );
      },
    ],
  ])("throws generic 400 for %s", async (_label, setup) => {
    const { sut, tokenRepo } = build();
    setup(tokenRepo);

    await expect(sut.execute({ token: RAW_TOKEN })).rejects.toMatchObject({
      message: "Verification link is invalid or has expired.",
      kind: "validation",
    });
  });

  it("collapses missing user to the same generic 400 (no info leak)", async () => {
    const { sut, userRepo, tokenRepo } = build();
    tokenRepo.findByTokenHash.mockResolvedValue(makeToken());
    userRepo.findById.mockResolvedValue(null);

    await expect(sut.execute({ token: RAW_TOKEN })).rejects.toMatchObject({
      message: "Verification link is invalid or has expired.",
      kind: "validation",
    });
  });

  it("throws a ValidationError", async () => {
    const { sut, tokenRepo } = build();
    tokenRepo.findByTokenHash.mockResolvedValue(null);

    await expect(sut.execute({ token: RAW_TOKEN })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});
