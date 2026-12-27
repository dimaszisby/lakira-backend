import { LinkTokenCrypto } from "@/features/shared/auth/infrastructure/providers/LinkTokenCrypto.js";
import { jest } from "@jest/globals";
import { createHash } from "node:crypto";
import { InviteUserToOrganization } from "@/features/auth/application/use-cases/InviteUserToOrganization.js";
import { OrganizationInviteRepository } from "@/features/auth/domain/repositories/OrganizationInviteRepository.js";
import { OrganizationRepository } from "@/features/auth/domain/repositories/OrganizationRepository.js";
import type { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { EmailSender } from "@/features/auth/application/ports/EmailSender.js";
import { Organization } from "@/features/auth/domain/entities/Organization.js";
import { OrganizationInvite } from "@/features/auth/domain/entities/OrganizationInvite.js";
import type { InviteUserToOrganizationDeps } from "@/features/auth/application/use-cases/InviteUserToOrganization.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import {
  EXCHANGES,
  QUEUES,
  ROUTING_KEYS,
} from "@/shared/application/messaging/job-routes.js";
import AppError from "@/utils/AppError.js";

/** The worker's run of a job: prepared inside its transaction, then sent (ADR-0108). */
const runJob = async (sut: any, arg: unknown, tx: unknown): Promise<void> => {
  const message = await sut.prepareInTransaction(arg, tx);
  if (message) await sut.send(message);
};

const NOW = new Date("2025-06-01T00:00:00Z");

const makeOrg = () =>
  Organization.fromPersistence({
    id: "org-1",
    name: "Acme Corp",
    slug: "acme-corp",
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const makeInviter = (passwordVersion = 0) =>
  AuthUser.fromPersistence({
    id: "user-1",
    email: "inviter@example.com",
    username: "inviter",
    passwordHash: "hash",
    passwordVersion,
    isPublicProfile: true,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  });

const INVITE_ID = "6f1c2a4e-8b3d-4e5f-9a7b-1c2d3e4f5a6b";

const makePendingInvite = (
  overrides: { expiresAt?: Date; acceptedAt?: Date | null } = {},
) =>
  OrganizationInvite.fromPersistence({
    id: INVITE_ID,
    organizationId: "org-1",
    email: "invited@example.com",
    role: "member",
    tokenHash: "hash",
    expiresAt: new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000),
    acceptedAt: null,
    invitedByUserId: "user-1",
    inviterPasswordVersion: 0,
    createdAt: NOW,
    ...overrides,
  });

const TX = { id: "tx" } as unknown as PersistenceTransaction;

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** The raw token in the link the email was built with. */
const tokenInLink = (
  buildEmailMock: jest.Mock<InviteUserToOrganizationDeps["buildEmail"]>,
) => new URL(buildEmailMock.mock.calls[0][0]).searchParams.get("token") ?? "";

const buildEmail = () => ({
  subject: "You've been invited",
  text: "Join us",
  html: "<p>Join us</p>",
});

// queue-failure-paths D-03: a fallback runs the job under the published message's id, so
// the worker's copy of it is a duplicate. This fake runs the work, or reports a duplicate.
// `events` records each commit and send in order (ADR-0105: the API sends after the commit).
const fakeIdempotency = (events: string[]) => {
  const outcome = { next: "processed" as "processed" | "duplicate" };
  const port: jest.Mocked<MessageIdempotencyPort> = {
    release: jest.fn(async (_key) => {
      events.push("release");
    }),
    complete: jest.fn(async (_key) => {
      events.push("complete");
    }),
    runOnce: jest.fn(async (_key, work) => {
      if (outcome.next === "duplicate") return "duplicate";
      await work(TX);
      events.push("commit");
      return "processed";
    }),
  };
  return { port, outcome };
};

const build = ({ queueEnabled = false } = {}) => {
  const events: string[] = [];
  const idempotency = fakeIdempotency(events);
  const inviteRepo: jest.Mocked<OrganizationInviteRepository> = {
    save: jest.fn(),
    findById: jest.fn(),
    findByTokenHash: jest.fn(),
    deletePendingByEmailAndOrg: jest.fn(),
    deletePendingSentBy: jest.fn(),
    findWaitingPage: jest.fn(),
    cancel: jest.fn(),
    replaceTokenHash: jest.fn(async () => true),
    spend: jest.fn(),
  };
  const orgRepo: jest.Mocked<OrganizationRepository> = {
    findById: jest.fn(),
    findByIds: jest.fn(),
    create: jest.fn(),
  };
  const userRepo: jest.Mocked<UserRepository> = {
    existsByEmail: jest.fn(),
    existsByUsername: jest.fn(),
    findById: jest.fn(async () => makeInviter()),
    findByIdForUpdate: jest.fn(),
    findByIds: jest.fn(),
    findByEmail: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
  const emailSender: jest.Mocked<EmailSender> = {
    send: jest.fn(async () => {
      events.push("send");
    }),
  };
  const queue: jest.Mocked<MessageQueuePort> = {
    isEnabled: jest.fn(() => queueEnabled),
    publish: jest.fn(async () => undefined),
    close: jest.fn(async () => undefined),
  };
  const tx: TransactionPort = {
    runInTransaction: jest.fn(
      async <T>(fn: (t: PersistenceTransaction) => Promise<T>) => {
        const result = await fn(TX);
        events.push("commit");
        return result;
      },
    ) as TransactionPort["runInTransaction"],
  };
  const buildEmailMock = jest
    .fn<InviteUserToOrganizationDeps["buildEmail"]>()
    .mockReturnValue(buildEmail());
  const sut = new InviteUserToOrganization(
    inviteRepo,
    orgRepo,
    userRepo,
    emailSender,
    queue,
    idempotency.port,
    tx,
    linkTokens,
    {
      frontendInviteUrl: "https://app.example.com/invites/accept",
      buildEmail: buildEmailMock,
      ttlDays: 7,
      now: () => NOW,
    },
  );
  return {
    sut,
    inviteRepo,
    orgRepo,
    userRepo,
    emailSender,
    queue,
    buildEmailMock,
    idempotency,
    events,
  };
};

const input = {
  organizationId: "org-1",
  email: "invited@example.com",
  role: "member" as const,
  inviterUserId: "user-1",
  inviterRole: "owner",
  inviterPasswordVersion: 0,
};

const linkTokens = new LinkTokenCrypto();

describe("InviteUserToOrganization", () => {
  beforeEach(() => jest.resetAllMocks());

  it("creates invite and sends email for valid owner request", async () => {
    const { sut, inviteRepo, orgRepo, emailSender } = build();
    orgRepo.findById.mockResolvedValue(makeOrg());
    inviteRepo.save.mockResolvedValue(makePendingInvite());
    emailSender.send.mockResolvedValue(undefined);

    await sut.execute({
      organizationId: "org-1",
      email: "  Invited@Example.COM  ",
      role: "member",
      inviterUserId: "user-1",
      inviterRole: "owner",
      inviterPasswordVersion: 0,
    });

    expect(orgRepo.findById).toHaveBeenCalledWith("org-1");
    expect(inviteRepo.deletePendingByEmailAndOrg).toHaveBeenCalledWith(
      "invited@example.com",
      "org-1",
      TX,
    );
    // With the queue off, the invite is saved inside the send's transaction.
    expect(inviteRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        email: "invited@example.com",
        role: "member",
      }),
      TX,
    );
    expect(emailSender.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: "invited@example.com" }),
    );
  });

  it("allows admin to invite", async () => {
    const { sut, inviteRepo, orgRepo, emailSender } = build();
    orgRepo.findById.mockResolvedValue(makeOrg());
    inviteRepo.save.mockResolvedValue(makePendingInvite());
    emailSender.send.mockResolvedValue(undefined);

    await expect(
      sut.execute({
        organizationId: "org-1",
        email: "new@example.com",
        role: "member",
        inviterUserId: "user-1",
        inviterRole: "admin",
        inviterPasswordVersion: 0,
      }),
    ).resolves.toBeUndefined();
  });

  it("throws 403 when inviter is a regular member", async () => {
    const { sut } = build();

    await expect(
      sut.execute({
        organizationId: "org-1",
        email: "new@example.com",
        role: "member",
        inviterUserId: "user-1",
        inviterRole: "member",
        inviterPasswordVersion: 0,
      }),
    ).rejects.toMatchObject({ kind: "forbidden" });
  });

  it("throws 404 when organization does not exist", async () => {
    const { sut, orgRepo } = build();
    orgRepo.findById.mockResolvedValue(null);

    await expect(
      sut.execute({
        organizationId: "org-missing",
        email: "new@example.com",
        role: "member",
        inviterUserId: "user-1",
        inviterRole: "owner",
        inviterPasswordVersion: 0,
      }),
    ).rejects.toMatchObject({ kind: "not_found" });
  });

  // ADR-0144: the version is the one the sender's session was opened with, so accepting
  // can tell an invite from before a password change.
  it("records the sender and the password version of their session", async () => {
    const { sut, inviteRepo, orgRepo, userRepo } = build();
    userRepo.findById.mockResolvedValue(makeInviter(3));
    orgRepo.findById.mockResolvedValue(makeOrg());
    inviteRepo.save.mockResolvedValue(makePendingInvite());

    await sut.execute({ ...input, inviterPasswordVersion: 3 });

    expect(inviteRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        invitedByUserId: "user-1",
        inviterPasswordVersion: 3,
      }),
      TX,
    );
  });

  it.each([
    { sender: "whose password changed since", found: makeInviter(1) },
    { sender: "who is gone", found: null },
  ])(
    "answers 401 to a sender $sender, and saves and sends nothing",
    async ({ found }) => {
      const { sut, inviteRepo, orgRepo, userRepo, emailSender } = build();
      userRepo.findById.mockResolvedValue(found);
      orgRepo.findById.mockResolvedValue(makeOrg());

      await expect(sut.execute(input)).rejects.toMatchObject({
        kind: "unauthorized",
      });

      expect(inviteRepo.deletePendingByEmailAndOrg).not.toHaveBeenCalled();
      expect(inviteRepo.save).not.toHaveBeenCalled();
      expect(emailSender.send).not.toHaveBeenCalled();
    },
  );

  // Issue #249, ADR-0093: re-inviting replaces a pending invite, chosen by the
  // frontend (its O-14). The earlier invite goes, with its token, in the same
  // transaction that saves the new one; the newer role wins.
  it("replaces a pending invite in the transaction that saves the new one", async () => {
    const { sut, orgRepo, inviteRepo, emailSender } = build();
    orgRepo.findById.mockResolvedValue(makeOrg());
    inviteRepo.save.mockResolvedValue(makePendingInvite());

    await expect(
      sut.execute({ ...input, role: "admin" }),
    ).resolves.toBeUndefined();

    expect(inviteRepo.deletePendingByEmailAndOrg).toHaveBeenCalledWith(
      "invited@example.com",
      "org-1",
      TX,
    );
    expect(
      inviteRepo.deletePendingByEmailAndOrg.mock.invocationCallOrder[0],
    ).toBeLessThan(inviteRepo.save.mock.invocationCallOrder[0]);
    expect(inviteRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ role: "admin" }),
      TX,
    );
    expect(emailSender.send).toHaveBeenCalledTimes(1);
  });

  // Kit pending-invite-uniqueness, D-01. The unique index covers expired
  // invites too; since #249 every pending one for the address goes first.
  it("deletes the address's pending invites before saving", async () => {
    const { sut, inviteRepo, orgRepo, emailSender } = build();
    orgRepo.findById.mockResolvedValue(makeOrg());
    inviteRepo.save.mockResolvedValue(makePendingInvite());
    emailSender.send.mockResolvedValue(undefined);

    await sut.execute({
      organizationId: "org-1",
      email: "  Invited@Example.COM  ",
      role: "member",
      inviterUserId: "user-1",
      inviterRole: "owner",
      inviterPasswordVersion: 0,
    });

    expect(inviteRepo.deletePendingByEmailAndOrg).toHaveBeenCalledWith(
      "invited@example.com",
      "org-1",
      TX,
    );
    expect(
      inviteRepo.deletePendingByEmailAndOrg.mock.invocationCallOrder[0],
    ).toBeLessThan(inviteRepo.save.mock.invocationCallOrder[0]);
  });

  // Two invites for one address racing: the second save loses at the index,
  // the repository answers 409, and no email goes out: the save comes first, with the
  // queue on or off (ADR-0134). Since #249 that race is the only 409.
  it.each([
    ["on", true],
    ["off", false],
  ])(
    "sends no email when save reports a pending invite, with the queue %s",
    async (_, queueEnabled) => {
      const { sut, inviteRepo, orgRepo, emailSender, queue } = build({
        queueEnabled,
      });
      orgRepo.findById.mockResolvedValue(makeOrg());
      inviteRepo.save.mockRejectedValue(
        new AppError("An invitation is already pending for this email", 409),
      );

      await expect(
        sut.execute({
          organizationId: "org-1",
          email: "invited@example.com",
          role: "member",
          inviterUserId: "user-1",
          inviterRole: "owner",
          inviterPasswordVersion: 0,
        }),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(emailSender.send).not.toHaveBeenCalled();
      expect(queue.publish).not.toHaveBeenCalled();
    },
  );

  it("stores SHA-256 hash, not raw token", async () => {
    const { sut, inviteRepo, orgRepo, emailSender } = build();
    orgRepo.findById.mockResolvedValue(makeOrg());
    inviteRepo.save.mockResolvedValue(makePendingInvite());
    emailSender.send.mockResolvedValue(undefined);

    await sut.execute({
      organizationId: "org-1",
      email: "new@example.com",
      role: "admin",
      inviterUserId: "user-1",
      inviterRole: "owner",
      inviterPasswordVersion: 0,
    });

    const savedData = inviteRepo.save.mock.calls[0][0];
    expect(savedData.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  // ADR-0134: the invite stays, because a provider slower than the send's bound may still
  // deliver its link (#392 Q63); the inviter's retry replaces it.
  it("keeps the saved invite and throws when the send fails with the queue off", async () => {
    const { sut, inviteRepo, orgRepo, emailSender } = build();
    orgRepo.findById.mockResolvedValue(makeOrg());
    inviteRepo.save.mockResolvedValue(makePendingInvite());
    emailSender.send.mockRejectedValue(new Error("SMTP down"));

    await expect(
      sut.execute({
        organizationId: "org-1",
        email: "new@example.com",
        role: "member",
        inviterUserId: "user-1",
        inviterRole: "owner",
        inviterPasswordVersion: 0,
      }),
    ).rejects.toThrow("SMTP down");
    expect(inviteRepo.save).toHaveBeenCalledTimes(1);
    // Once, before the save: nothing deletes the invite after the failure.
    expect(inviteRepo.deletePendingByEmailAndOrg).toHaveBeenCalledTimes(1);
  });

  // ADR-0105 (X62): a request holds no connection while it waits on the provider.
  // ADR-0134: and what it sends is already saved.
  it("sends after its transaction commits, with the queue off", async () => {
    const { sut, inviteRepo, orgRepo, emailSender, buildEmailMock, events } =
      build();
    orgRepo.findById.mockResolvedValue(makeOrg());
    inviteRepo.save.mockResolvedValue(makePendingInvite());

    await sut.execute(input);

    expect(inviteRepo.save.mock.calls[0][1]).toBe(TX);
    expect(events).toEqual(["commit", "send"]);
    expect(emailSender.send).toHaveBeenCalledTimes(1);
    // The saved hash is the emailed token's.
    expect(inviteRepo.save.mock.calls[0][0].tokenHash).toBe(
      sha256(tokenInLink(buildEmailMock)),
    );
    expect(inviteRepo.replaceTokenHash).not.toHaveBeenCalled();
  });

  describe("with the queue on (ADR-0070)", () => {
    it("publishes the invite id, and nothing else, and sends nothing in the request", async () => {
      const { sut, inviteRepo, orgRepo, emailSender, queue } = build({
        queueEnabled: true,
      });
      orgRepo.findById.mockResolvedValue(makeOrg());
      inviteRepo.save.mockResolvedValue(makePendingInvite());

      await sut.execute(input);

      // #249: the replaced invite and the new one commit together, before the
      // publish; the send is not in that transaction.
      expect(inviteRepo.deletePendingByEmailAndOrg.mock.calls[0][2]).toBe(TX);
      expect(inviteRepo.save.mock.calls[0][1]).toBe(TX);
      expect(queue.publish).toHaveBeenCalledTimes(1);
      const [exchange, payload, options] = queue.publish.mock.calls[0];
      expect(exchange).toBe(EXCHANGES.JOBS);
      // durable-invite-email D-01: no address, no token in the broker.
      expect(payload).toEqual({ inviteId: INVITE_ID });
      expect(options.routingKey).toBe(ROUTING_KEYS.AUTH_SEND_INVITE_EMAIL);
      expect(options.messageId).toMatch(/^[0-9a-f-]{36}$/);
      expect(emailSender.send).not.toHaveBeenCalled();
    });

    it("sends in the request with a fresh token when the publish fails", async () => {
      const {
        sut,
        inviteRepo,
        orgRepo,
        emailSender,
        queue,
        buildEmailMock,
        idempotency,
      } = build({ queueEnabled: true });
      orgRepo.findById.mockResolvedValue(makeOrg());
      inviteRepo.save.mockResolvedValue(makePendingInvite());
      inviteRepo.findById.mockResolvedValue(makePendingInvite());
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));

      await expect(sut.execute(input)).resolves.toBeUndefined();

      // queue-failure-paths D-03 (X68): the job itself, under the published id.
      expect(idempotency.port.runOnce).toHaveBeenCalledWith(
        {
          messageId: queue.publish.mock.calls[0][2].messageId,
          queue: QUEUES.AUTH_SEND_INVITE_EMAIL,
        },
        expect.any(Function),
        { pending: true },
      );

      expect(inviteRepo.replaceTokenHash).toHaveBeenCalledWith(
        INVITE_ID,
        sha256(tokenInLink(buildEmailMock)),
        TX,
      );
      expect(emailSender.send).toHaveBeenCalledTimes(1);
    });

    // ADR-0105 (X62): the publish, then the fallback's commit, then its send.
    it("sends the fallback after its transaction commits", async () => {
      const { sut, inviteRepo, orgRepo, queue, events, idempotency } = build({
        queueEnabled: true,
      });
      orgRepo.findById.mockResolvedValue(makeOrg());
      inviteRepo.save.mockResolvedValue(makePendingInvite());
      inviteRepo.findById.mockResolvedValue(makePendingInvite());
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));

      await sut.execute(input);

      // The invite's own commit, then the job's, then the send, then its completion.
      expect(events).toEqual(["commit", "commit", "send", "complete"]);
      expect(idempotency.port.release).not.toHaveBeenCalled();
    });

    // #376 Z60: the invite stays, so a copy of the job the broker holds still sends a link
    // that works; a re-invite replaces it (ADR-0093).
    it("releases the job's record and throws when the publish and the send both fail", async () => {
      const { sut, inviteRepo, orgRepo, emailSender, queue, idempotency } =
        build({
          queueEnabled: true,
        });
      orgRepo.findById.mockResolvedValue(makeOrg());
      inviteRepo.save.mockResolvedValue(makePendingInvite());
      inviteRepo.findById.mockResolvedValue(makePendingInvite());
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));
      emailSender.send.mockRejectedValue(new Error("SMTP down"));

      await expect(sut.execute(input)).rejects.toThrow("SMTP down");

      expect(idempotency.port.release).toHaveBeenCalledWith({
        messageId: queue.publish.mock.calls[0][2].messageId,
        queue: QUEUES.AUTH_SEND_INVITE_EMAIL,
      });
    });

    it("sends nothing, and keeps the invite, when the worker already sent it", async () => {
      const { sut, inviteRepo, orgRepo, emailSender, queue, idempotency } =
        build({ queueEnabled: true });
      orgRepo.findById.mockResolvedValue(makeOrg());
      inviteRepo.save.mockResolvedValue(makePendingInvite());
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));
      idempotency.outcome.next = "duplicate";

      await expect(sut.execute(input)).resolves.toBeUndefined();
      expect(emailSender.send).not.toHaveBeenCalled();
    });
  });

  describe("prepareInTransaction, then send (the worker's side)", () => {
    it("replaces the token hash through the transaction and sends its link", async () => {
      const { sut, inviteRepo, orgRepo, emailSender, buildEmailMock } = build();
      inviteRepo.findById.mockResolvedValue(makePendingInvite());
      orgRepo.findById.mockResolvedValue(makeOrg());

      await runJob(sut, INVITE_ID, TX);

      expect(inviteRepo.findById).toHaveBeenCalledWith(INVITE_ID, TX);
      // One connection per job (worker-cancel-and-one-connection-per-job D-02).
      expect(orgRepo.findById).toHaveBeenCalledWith("org-1", TX);
      expect(inviteRepo.replaceTokenHash).toHaveBeenCalledWith(
        INVITE_ID,
        sha256(tokenInLink(buildEmailMock)),
        TX,
      );
      // The template is handed no organization name (#311, ADR-0101).
      expect(buildEmailMock.mock.calls[0]).toHaveLength(2);
      expect(emailSender.send.mock.calls[0][0].to).toBe("invited@example.com");
    });

    // #319 Y66: a re-invite or a revoke between the read and the update leaves
    // no row to hold the new hash. Its link would name a token stored nowhere.
    it("sends nothing when the invite is gone before its token is stored", async () => {
      const { sut, inviteRepo, orgRepo, emailSender, buildEmailMock } = build();
      inviteRepo.findById.mockResolvedValue(makePendingInvite());
      orgRepo.findById.mockResolvedValue(makeOrg());
      inviteRepo.replaceTokenHash.mockResolvedValue(false);

      await expect(sut.prepareInTransaction(INVITE_ID, TX)).resolves.toBeNull();
      await runJob(sut, INVITE_ID, TX);

      expect(buildEmailMock).not.toHaveBeenCalled();
      expect(emailSender.send).not.toHaveBeenCalled();
    });

    // D-02: the throw is what rolls the hash back and retries the job.
    it("throws when the send fails", async () => {
      const { sut, inviteRepo, orgRepo, emailSender } = build();
      inviteRepo.findById.mockResolvedValue(makePendingInvite());
      orgRepo.findById.mockResolvedValue(makeOrg());
      emailSender.send.mockRejectedValue(new Error("SMTP down"));

      await expect(runJob(sut, INVITE_ID, TX)).rejects.toThrow("SMTP down");
    });

    it.each([
      ["gone", null],
      ["accepted", makePendingInvite({ acceptedAt: NOW })],
      ["expired", makePendingInvite({ expiresAt: NOW })],
    ])("sends nothing when the invite is %s", async (_label, invite) => {
      const { sut, inviteRepo, orgRepo, emailSender } = build();
      inviteRepo.findById.mockResolvedValue(invite);
      orgRepo.findById.mockResolvedValue(makeOrg());

      await runJob(sut, INVITE_ID, TX);

      expect(inviteRepo.replaceTokenHash).not.toHaveBeenCalled();
      expect(emailSender.send).not.toHaveBeenCalled();
    });
  });
});
