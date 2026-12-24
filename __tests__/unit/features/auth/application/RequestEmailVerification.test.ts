import { LinkTokenCrypto } from "@/features/shared/auth/infrastructure/providers/LinkTokenCrypto.js";
import { jest } from "@jest/globals";
import {
  RequestEmailVerification,
  VERIFICATION_TOKEN_TTL_SEC,
} from "@/features/auth/application/use-cases/RequestEmailVerification.js";
import { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { EmailVerificationTokenRepository } from "@/features/auth/domain/repositories/EmailVerificationTokenRepository.js";
import { EmailSender } from "@/features/auth/application/ports/EmailSender.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { EmailVerificationToken } from "@/features/auth/domain/entities/EmailVerificationToken.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { buildEmailVerificationEmail } from "@/features/auth/infrastructure/email/templates/email-verification.js";

/** The worker's run of a job: prepared inside its transaction, then sent (ADR-0108). */
const runJob = async (sut: any, arg: unknown, tx: unknown): Promise<void> => {
  const message = await sut.prepareInTransaction(arg, tx);
  if (message) await sut.send(message);
};

const EXECUTE_TX = { id: "tx-execute" } as unknown as PersistenceTransaction;

const FROZEN_NOW = new Date("2026-05-08T10:00:00.000Z");

const makeUser = (emailVerifiedAt: Date | null = null) =>
  AuthUser.fromPersistence({
    id: "user-1",
    email: "user@example.com",
    username: "tester",
    passwordHash: "hash",
    isPublicProfile: true,
    emailVerifiedAt,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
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
  const emailSender: jest.Mocked<EmailSender> = {
    send: jest.fn(),
  };
  const committed: boolean[] = [];
  const tx: TransactionPort = {
    runInTransaction: async (fn) => {
      const result = await fn(EXECUTE_TX);
      committed.push(true);
      return result;
    },
  };
  const sut = new RequestEmailVerification(
    userRepo,
    tokenRepo,
    emailSender,
    tx,
    linkTokens,
    {
      frontendVerifyUrl: "https://app.example.com/verify-email",
      buildEmail: buildEmailVerificationEmail,
      now: () => FROZEN_NOW,
    },
  );
  return { sut, userRepo, tokenRepo, emailSender, committed };
};

const linkTokens = new LinkTokenCrypto();

describe("RequestEmailVerification use case", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("revokes prior tokens, persists hashed token, and sends email when user is unverified", async () => {
    const { sut, userRepo, tokenRepo, emailSender } = build();
    const user = makeUser(null);
    userRepo.findByIdForUpdate.mockResolvedValue(user);
    tokenRepo.save.mockImplementation(async (data) =>
      EmailVerificationToken.fromPersistence({
        id: "token-1",
        userId: data.userId,
        tokenHash: data.tokenHash,
        expiresAt: data.expiresAt,
        usedAt: null,
        createdAt: FROZEN_NOW,
      }),
    );

    await sut.execute({ userId: "user-1" });

    // One transaction, the user's row locked first (#392 Q64).
    expect(userRepo.findByIdForUpdate).toHaveBeenCalledWith(
      "user-1",
      EXECUTE_TX,
    );
    expect(tokenRepo.revokeAllForUser).toHaveBeenCalledWith(
      user.id,
      FROZEN_NOW,
      EXECUTE_TX,
    );
    expect(userRepo.findByIdForUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      tokenRepo.revokeAllForUser.mock.invocationCallOrder[0],
    );
    expect(tokenRepo.save).toHaveBeenCalledTimes(1);
    expect(tokenRepo.save.mock.calls[0][1]).toBe(EXECUTE_TX);

    const saved = tokenRepo.save.mock.calls[0][0];
    expect(saved.userId).toBe(user.id);
    expect(saved.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.expiresAt.getTime()).toBe(
      FROZEN_NOW.getTime() + VERIFICATION_TOKEN_TTL_SEC * 1000,
    );

    expect(emailSender.send).toHaveBeenCalledTimes(1);
    const sent = emailSender.send.mock.calls[0][0];
    expect(sent.to).toBe(user.email);
    expect(sent.subject).toMatch(/verify/i);
    expect(sent.text).toContain("https://app.example.com/verify-email?token=");
    const linkToken = decodeURIComponent(
      sent.text.split("?token=")[1].split(/\s/)[0],
    );
    expect(linkToken).not.toBe(saved.tokenHash);
  });

  // ADR-0105: no connection is held while the provider is waited on.
  it("sends after its transaction commits", async () => {
    const { sut, userRepo, emailSender, committed } = build();
    userRepo.findByIdForUpdate.mockResolvedValue(makeUser(null));
    const committedAtSend: number[] = [];
    emailSender.send.mockImplementation(async () => {
      committedAtSend.push(committed.length);
    });

    await sut.execute({ userId: "user-1" });

    expect(committedAtSend).toEqual([1]);
  });

  it("returns silently when user is not found", async () => {
    const { sut, userRepo, tokenRepo, emailSender } = build();
    userRepo.findByIdForUpdate.mockResolvedValue(null);

    await expect(sut.execute({ userId: "missing" })).resolves.toBeUndefined();

    expect(tokenRepo.revokeAllForUser).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it("returns silently when user is already verified", async () => {
    const { sut, userRepo, tokenRepo, emailSender } = build();
    userRepo.findByIdForUpdate.mockResolvedValue(makeUser(FROZEN_NOW));

    await sut.execute({ userId: "user-1" });

    expect(tokenRepo.revokeAllForUser).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  // #425 K65: the background task it runs in logs it and reports it.
  it("lets a failed send reach its caller", async () => {
    const { sut, userRepo, tokenRepo, emailSender } = build();
    userRepo.findByIdForUpdate.mockResolvedValue(makeUser(null));
    tokenRepo.save.mockImplementation(async (data) =>
      EmailVerificationToken.fromPersistence({
        id: "token-1",
        userId: data.userId,
        tokenHash: data.tokenHash,
        expiresAt: data.expiresAt,
        usedAt: null,
        createdAt: FROZEN_NOW,
      }),
    );
    emailSender.send.mockRejectedValue(new Error("smtp down"));

    await expect(sut.execute({ userId: "user-1" })).rejects.toThrow(
      "smtp down",
    );
  });

  // durable-verification-email D-03: the queued job writes the token in the
  // caller's transaction and lets a failed send throw, so both roll back.
  describe("prepareInTransaction, then send (the worker's side)", () => {
    const TX = { id: "tx-1" };
    const saveToken = (tokenRepo: ReturnType<typeof build>["tokenRepo"]) =>
      tokenRepo.save.mockImplementation(async (data) =>
        EmailVerificationToken.fromPersistence({
          id: "token-1",
          userId: data.userId,
          tokenHash: data.tokenHash,
          expiresAt: data.expiresAt,
          usedAt: null,
          createdAt: FROZEN_NOW,
        }),
      );

    it("writes through the transaction and sends", async () => {
      const { sut, userRepo, tokenRepo, emailSender } = build();
      userRepo.findByIdForUpdate.mockResolvedValue(makeUser(null));
      saveToken(tokenRepo);

      await runJob(sut, "user-1", TX);

      // One connection per job (worker-cancel-and-one-connection-per-job D-02).
      expect(userRepo.findByIdForUpdate).toHaveBeenCalledWith("user-1", TX);
      expect(tokenRepo.revokeAllForUser).toHaveBeenCalledWith(
        "user-1",
        FROZEN_NOW,
        TX,
      );
      expect(tokenRepo.save).toHaveBeenCalledWith(expect.any(Object), TX);
      expect(emailSender.send).toHaveBeenCalledTimes(1);
    });

    it("throws when the send fails, after writing the token", async () => {
      const { sut, userRepo, tokenRepo, emailSender } = build();
      userRepo.findByIdForUpdate.mockResolvedValue(makeUser(null));
      saveToken(tokenRepo);
      emailSender.send.mockRejectedValue(new Error("smtp down"));

      await expect(runJob(sut, "user-1", TX)).rejects.toThrow("smtp down");
      expect(tokenRepo.save).toHaveBeenCalledTimes(1);
    });

    it("sends nothing to a missing or verified user", async () => {
      const { sut, userRepo, tokenRepo, emailSender } = build();
      userRepo.findByIdForUpdate.mockResolvedValueOnce(null);
      userRepo.findByIdForUpdate.mockResolvedValueOnce(makeUser(FROZEN_NOW));

      await runJob(sut, "missing", TX);
      await runJob(sut, "user-1", TX);

      expect(tokenRepo.save).not.toHaveBeenCalled();
      expect(emailSender.send).not.toHaveBeenCalled();
    });
  });
});
