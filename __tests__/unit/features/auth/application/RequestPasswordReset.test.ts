import { LinkTokenCrypto } from "@/features/shared/auth/infrastructure/providers/LinkTokenCrypto.js";
import { jest } from "@jest/globals";
import {
  RequestPasswordReset,
  RESET_TOKEN_TTL_MINUTES,
} from "@/features/auth/application/use-cases/RequestPasswordReset.js";
import { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { PasswordResetTokenRepository } from "@/features/auth/domain/repositories/PasswordResetTokenRepository.js";
import { EmailSender } from "@/features/auth/application/ports/EmailSender.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { PasswordResetToken } from "@/features/auth/domain/entities/PasswordResetToken.js";
import { buildPasswordResetEmail } from "@/features/auth/infrastructure/email/templates/password-reset.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import {
  EXCHANGES,
  QUEUES,
  ROUTING_KEYS,
} from "@/shared/application/messaging/job-routes.js";
import logger from "@/utils/logger.js";

/** The worker's run of a job: prepared inside its transaction, then sent (ADR-0108). */
const runJob = async (sut: any, arg: unknown, tx: unknown): Promise<void> => {
  const message = await sut.prepareInTransaction(arg, tx);
  if (message) await sut.send(message);
};

const FROZEN_NOW = new Date("2026-04-24T10:00:00.000Z");

const makeUser = () =>
  AuthUser.fromPersistence({
    id: "user-1",
    email: "user@example.com",
    username: "tester",
    passwordHash: "hash",
    isPublicProfile: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const TX = { id: "tx" } as unknown as PersistenceTransaction;

// queue-failure-paths D-03: a fallback runs the job under the published message's id, so
// the worker's copy of it is a duplicate. This fake runs the work, or reports a duplicate.
// `committed` turns true once the work's transaction would commit (ADR-0105).
const fakeIdempotency = () => {
  const outcome = {
    next: "processed" as "processed" | "duplicate",
    committed: false,
  };
  const port: jest.Mocked<MessageIdempotencyPort> = {
    release: jest.fn(async (_key) => {}),
    complete: jest.fn(async (_key) => {}),
    runOnce: jest.fn(async (_key, work) => {
      if (outcome.next === "duplicate") return "duplicate";
      await work(TX);
      outcome.committed = true;
      return "processed";
    }),
  };
  return { port, outcome };
};

const build = ({ queueEnabled = false } = {}) => {
  const idempotency = fakeIdempotency();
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
  const emailSender: jest.Mocked<EmailSender> = {
    send: jest.fn(),
  };
  const queue: jest.Mocked<MessageQueuePort> = {
    isEnabled: jest.fn(() => queueEnabled),
    publish: jest.fn(async () => undefined),
    close: jest.fn(async () => undefined),
  };
  const committed: boolean[] = [];
  const tx: TransactionPort = {
    runInTransaction: jest.fn(
      async <T>(fn: (t: PersistenceTransaction) => Promise<T>) => {
        const result = await fn(TX);
        committed.push(true);
        return result;
      },
    ) as TransactionPort["runInTransaction"],
  };
  const sut = new RequestPasswordReset(
    userRepo,
    tokenRepo,
    emailSender,
    queue,
    idempotency.port,
    tx,
    linkTokens,
    {
      frontendResetUrl: "https://app.example.com/reset-password",
      buildEmail: buildPasswordResetEmail,
      now: () => FROZEN_NOW,
    },
  );
  return {
    sut,
    userRepo,
    tokenRepo,
    emailSender,
    queue,
    idempotency,
    committed,
  };
};

const savedToken = async (data: {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}) =>
  PasswordResetToken.fromPersistence({
    id: "token-1",
    userId: data.userId,
    tokenHash: data.tokenHash,
    expiresAt: data.expiresAt,
    usedAt: null,
    createdAt: FROZEN_NOW,
  });

const linkTokens = new LinkTokenCrypto();

describe("RequestPasswordReset use case", () => {
  it("invalidates prior tokens, persists hashed token, and sends email when user exists", async () => {
    const { sut, userRepo, tokenRepo, emailSender } = build();
    const user = makeUser();
    userRepo.findByEmail.mockResolvedValue(user);
    userRepo.findByIdForUpdate.mockResolvedValue(user);
    tokenRepo.create.mockImplementation(async (data) =>
      PasswordResetToken.fromPersistence({
        id: "token-1",
        userId: data.userId,
        tokenHash: data.tokenHash,
        expiresAt: data.expiresAt,
        usedAt: null,
        createdAt: FROZEN_NOW,
      }),
    );

    await sut.execute({ email: "User@Example.COM " });

    expect(userRepo.findByEmail).toHaveBeenCalledWith("user@example.com");
    // One transaction, the user's row locked first (#392 Q64).
    expect(userRepo.findByIdForUpdate).toHaveBeenCalledWith(user.id, TX);
    expect(tokenRepo.invalidateAllForUser).toHaveBeenCalledWith(
      user.id,
      FROZEN_NOW,
      TX,
    );
    expect(userRepo.findByIdForUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      tokenRepo.invalidateAllForUser.mock.invocationCallOrder[0],
    );
    expect(tokenRepo.create).toHaveBeenCalledTimes(1);
    expect(tokenRepo.create.mock.calls[0][1]).toBe(TX);

    const created = tokenRepo.create.mock.calls[0][0];
    expect(created.userId).toBe(user.id);
    expect(created.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(created.expiresAt.getTime()).toBe(
      FROZEN_NOW.getTime() + RESET_TOKEN_TTL_MINUTES * 60 * 1000,
    );

    expect(emailSender.send).toHaveBeenCalledTimes(1);
    const sent = emailSender.send.mock.calls[0][0];
    expect(sent.to).toBe(user.email);
    expect(sent.subject).toMatch(/reset/i);
    expect(sent.text).toContain(
      "https://app.example.com/reset-password?token=",
    );
    // The raw token must NOT equal the persisted hash
    const linkToken = decodeURIComponent(
      sent.text.split("?token=")[1].split(/\s/)[0],
    );
    expect(linkToken.length).toBeGreaterThan(0);
    expect(linkToken).not.toBe(created.tokenHash);
  });

  it("returns silently when user is unknown (anti-enumeration)", async () => {
    const { sut, userRepo, tokenRepo, emailSender } = build();
    userRepo.findByEmail.mockResolvedValue(null);

    await expect(
      sut.execute({ email: "missing@example.com" }),
    ).resolves.toBeUndefined();

    expect(tokenRepo.invalidateAllForUser).not.toHaveBeenCalled();
    expect(tokenRepo.create).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  // ADR-0105: no connection is held while the provider is waited on.
  it("sends after its transaction commits, with the queue off", async () => {
    const { sut, userRepo, tokenRepo, emailSender, committed } = build();
    userRepo.findByEmail.mockResolvedValue(makeUser());
    userRepo.findByIdForUpdate.mockResolvedValue(makeUser());
    tokenRepo.create.mockImplementation(savedToken);
    const committedAtSend: number[] = [];
    emailSender.send.mockImplementation(async () => {
      committedAtSend.push(committed.length);
    });

    await sut.execute({ email: "user@example.com" });

    expect(committedAtSend).toEqual([1]);
  });

  it("sends nothing when the user is gone once its row is locked", async () => {
    const { sut, userRepo, tokenRepo, emailSender } = build();
    userRepo.findByEmail.mockResolvedValue(makeUser());
    userRepo.findByIdForUpdate.mockResolvedValue(null);

    await sut.execute({ email: "user@example.com" });

    expect(tokenRepo.create).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  // #425 K65: the background task it runs in reports it. The log names the user, whom the
  // task does not know.
  it("logs a failed send by user id, and lets it reach its caller", async () => {
    const { sut, userRepo, tokenRepo, emailSender } = build();
    userRepo.findByEmail.mockResolvedValue(makeUser());
    userRepo.findByIdForUpdate.mockResolvedValue(makeUser());
    tokenRepo.create.mockImplementation(async (data) =>
      PasswordResetToken.fromPersistence({
        id: "token-1",
        userId: data.userId,
        tokenHash: data.tokenHash,
        expiresAt: data.expiresAt,
        usedAt: null,
        createdAt: FROZEN_NOW,
      }),
    );
    const failure = new Error("smtp down");
    emailSender.send.mockRejectedValue(failure);
    const error = jest.spyOn(logger, "error").mockImplementation(() => logger);

    await expect(sut.execute({ email: "user@example.com" })).rejects.toBe(
      failure,
    );
    expect(error.mock.calls).toEqual([
      [
        "Failed to send password reset email",
        { userId: "user-1", error: failure },
      ],
    ]);
  });

  describe("with the queue on (ADR-0069)", () => {
    it("publishes the user id, and nothing else, and sends nothing in the request", async () => {
      const { sut, userRepo, tokenRepo, emailSender, queue } = build({
        queueEnabled: true,
      });
      userRepo.findByEmail.mockResolvedValue(makeUser());

      await sut.execute({ email: "User@Example.COM " });

      expect(queue.publish).toHaveBeenCalledTimes(1);
      const [exchange, payload, options] = queue.publish.mock.calls[0];
      expect(exchange).toBe(EXCHANGES.JOBS);
      // durable-password-reset-email D-01: no address, no token in the broker.
      expect(payload).toEqual({ userId: "user-1" });
      expect(options.routingKey).toBe(
        ROUTING_KEYS.AUTH_SEND_PASSWORD_RESET_EMAIL,
      );
      expect(options.messageId).toMatch(/^[0-9a-f-]{36}$/);
      expect(tokenRepo.create).not.toHaveBeenCalled();
      expect(emailSender.send).not.toHaveBeenCalled();
    });

    it("publishes nothing for an unknown address", async () => {
      const { sut, userRepo, queue } = build({ queueEnabled: true });
      userRepo.findByEmail.mockResolvedValue(null);

      await sut.execute({ email: "missing@example.com" });

      expect(queue.publish).not.toHaveBeenCalled();
    });

    // D-04: a failed publish never fails the request.
    it("sends in the request, without throwing, when the publish fails", async () => {
      const { sut, userRepo, tokenRepo, emailSender, queue } = build({
        queueEnabled: true,
      });
      userRepo.findByEmail.mockResolvedValue(makeUser());
      // The fallback is the job, which reads the user by id (queue-failure-paths D-03).
      userRepo.findByIdForUpdate.mockResolvedValue(makeUser());
      tokenRepo.create.mockImplementation(savedToken);
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));

      await expect(
        sut.execute({ email: "user@example.com" }),
      ).resolves.toBeUndefined();

      expect(tokenRepo.create).toHaveBeenCalledTimes(1);
      expect(emailSender.send).toHaveBeenCalledTimes(1);
    });

    // queue-failure-paths D-03 (X68): the publish may have reached the broker.
    it("sends the job under the published message id and the job's queue, through its transaction", async () => {
      const { sut, userRepo, tokenRepo, emailSender, queue, idempotency } =
        build({ queueEnabled: true });
      userRepo.findByEmail.mockResolvedValue(makeUser());
      userRepo.findByIdForUpdate.mockResolvedValue(makeUser());
      tokenRepo.create.mockImplementation(savedToken);
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));

      await sut.execute({ email: "user@example.com" });

      expect(idempotency.port.runOnce).toHaveBeenCalledWith(
        {
          messageId: queue.publish.mock.calls[0][2].messageId,
          queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL,
        },
        expect.any(Function),
        { pending: true },
      );
      expect(tokenRepo.create.mock.calls[0][1]).toBe(TX);
      expect(emailSender.send).toHaveBeenCalledTimes(1);
    });

    // ADR-0105 (X62): the request holds no connection while it waits on the provider.
    it("sends the fallback after its transaction commits", async () => {
      const { sut, userRepo, tokenRepo, emailSender, queue, idempotency } =
        build({ queueEnabled: true });
      userRepo.findByEmail.mockResolvedValue(makeUser());
      userRepo.findByIdForUpdate.mockResolvedValue(makeUser());
      tokenRepo.create.mockImplementation(savedToken);
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));
      const committedAtSend: boolean[] = [];
      emailSender.send.mockImplementation(async () => {
        committedAtSend.push(idempotency.outcome.committed);
      });

      await sut.execute({ email: "user@example.com" });

      expect(committedAtSend).toEqual([true]);
    });

    it("sends nothing when the worker already sent the job", async () => {
      const { sut, userRepo, emailSender, queue, idempotency } = build({
        queueEnabled: true,
      });
      userRepo.findByEmail.mockResolvedValue(makeUser());
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));
      idempotency.outcome.next = "duplicate";

      await expect(
        sut.execute({ email: "user@example.com" }),
      ).resolves.toBeUndefined();
      expect(emailSender.send).not.toHaveBeenCalled();
    });

    // ADR-0105: the job's record is released, so a copy that reached the broker is sent.
    it("releases the job, and lets the failure reach its caller, when the fallback's send fails", async () => {
      const { sut, userRepo, tokenRepo, emailSender, queue, idempotency } =
        build({
          queueEnabled: true,
        });
      userRepo.findByEmail.mockResolvedValue(makeUser());
      userRepo.findByIdForUpdate.mockResolvedValue(makeUser());
      tokenRepo.create.mockImplementation(savedToken);
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));
      emailSender.send.mockRejectedValue(new Error("smtp down"));

      await expect(sut.execute({ email: "user@example.com" })).rejects.toThrow(
        "smtp down",
      );
      expect(idempotency.port.release).toHaveBeenCalledWith({
        messageId: queue.publish.mock.calls[0][2].messageId,
        queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL,
      });
    });
  });

  describe("prepareInTransaction, then send (the worker's side)", () => {
    const tx = { id: "tx" } as unknown as PersistenceTransaction;

    it("writes both token calls through the transaction and sends", async () => {
      const { sut, userRepo, tokenRepo, emailSender } = build();
      const user = makeUser();
      userRepo.findByIdForUpdate.mockResolvedValue(user);
      tokenRepo.create.mockImplementation(savedToken);

      await runJob(sut, user.id, tx);

      // One connection per job: the read goes through the job's transaction
      // (worker-cancel-and-one-connection-per-job D-02).
      expect(userRepo.findByIdForUpdate).toHaveBeenCalledWith(user.id, tx);
      expect(tokenRepo.invalidateAllForUser).toHaveBeenCalledWith(
        user.id,
        FROZEN_NOW,
        tx,
      );
      expect(tokenRepo.create.mock.calls[0][1]).toBe(tx);
      expect(emailSender.send).toHaveBeenCalledTimes(1);
      expect(emailSender.send.mock.calls[0][0].to).toBe(user.email);
    });

    // D-02: the throw is what rolls the token back and retries the job.
    it("throws when the send fails", async () => {
      const { sut, userRepo, tokenRepo, emailSender } = build();
      userRepo.findByIdForUpdate.mockResolvedValue(makeUser());
      tokenRepo.create.mockImplementation(savedToken);
      emailSender.send.mockRejectedValue(new Error("smtp down"));

      await expect(runJob(sut, "user-1", tx)).rejects.toThrow("smtp down");
    });

    it("does nothing when the user no longer exists", async () => {
      const { sut, userRepo, tokenRepo, emailSender } = build();
      userRepo.findByIdForUpdate.mockResolvedValue(null);

      await runJob(sut, "user-1", tx);

      expect(tokenRepo.create).not.toHaveBeenCalled();
      expect(emailSender.send).not.toHaveBeenCalled();
    });
  });
});
