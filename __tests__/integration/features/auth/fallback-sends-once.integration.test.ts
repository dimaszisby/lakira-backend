import { createHash } from "node:crypto";
import { buildWiredAuthFeature } from "@/composition/auth.js";
import type {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import type { IncomingMessage } from "@/shared/application/ports/MessageHandlerPort.js";
import type {
  MessagePayload,
  MessageQueuePort,
  PublishOptions,
} from "@/shared/application/ports/MessageQueuePort.js";
import { QUEUES } from "@/shared/application/messaging/job-routes.js";
import { SendInFlightError } from "@/shared/application/errors/SendInFlightError.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
import { models, sequelize } from "@/infrastructure/db/models.js";
import { SequelizeMessageIdempotency } from "@/shared/infrastructure/queue/SequelizeMessageIdempotency.js";
import { QueryTypes } from "sequelize";
import { TEST_ORG_ID, createUserRow } from "../../helpers/db-fixtures.js";

/**
 * Kit queue-failure-paths D-03 (audit 2026-10-20 X68). A publish that times out may still
 * have reached the broker. The fallback then sent the email in process and the worker sent it
 * again, and the second token replaced the first. Now the fallback is the job itself, under
 * the message id it tried to publish, so whichever runs second is a duplicate.
 */
class RecordingEmailSender implements EmailSender {
  sent: EmailMessage[] = [];
  /** How many sends to fail before one succeeds. */
  failNext = 0;
  /** Runs at the start of each send, while the caller waits on it. */
  onSend: (message: EmailMessage) => Promise<void> = async () => undefined;

  async send(message: EmailMessage): Promise<void> {
    await this.onSend(message);
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("provider down");
    }
    this.sent.push(message);
  }
}

/** Connections to this database holding a transaction open while doing nothing. */
const idleInTransaction = async () => {
  const [row] = await sequelize.query<{ n: string }>(
    `SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND state LIKE 'idle in transaction%'`,
    { type: QueryTypes.SELECT },
  );
  return Number(row!.n);
};

/**
 * The job's dedup row as another connection sees it: only once it has committed. Read
 * through the pool, as the request's next query would be (ADR-0105).
 */
const committedJob = async (job: Published) => {
  const rows = await sequelize.query<{ queue: string }>(
    "SELECT queue FROM processed_messages WHERE message_id = :messageId",
    {
      replacements: { messageId: job.options.messageId },
      type: QueryTypes.SELECT,
    },
  );
  return rows.length;
};

type Published = { payload: MessagePayload; options: PublishOptions };

/**
 * A publish that reached the broker and then timed out. `beforeTimeout` stands for the worker
 * taking the message while the confirm is still outstanding.
 */
class TimedOutQueue implements MessageQueuePort {
  published: Published[] = [];
  beforeTimeout: (job: Published) => Promise<void> = async () => undefined;

  isEnabled(): boolean {
    return true;
  }

  async publish(
    _exchange: string,
    payload: MessagePayload,
    options: PublishOptions,
  ): Promise<void> {
    const job = { payload, options };
    this.published.push(job);
    await this.beforeTimeout(job);
    throw new Error("Timeout");
  }

  async close(): Promise<void> {}
}

/** The message the worker would receive for `job`. */
const delivered = ({ payload, options }: Published): IncomingMessage => ({
  content: Buffer.from(JSON.stringify(payload)),
  properties: { messageId: options.messageId },
});

const setup = () => {
  const sender = new RecordingEmailSender();
  const queue = new TimedOutQueue();
  const feature = buildWiredAuthFeature({
    emailSender: sender,
    messageQueue: queue,
  });
  return { sender, queue, feature };
};

/** Invites an address of its own, as an owner of the test organization. */
const invite = async (feature: ReturnType<typeof setup>["feature"]) => {
  const inviter = await createUserRow();
  await feature.inviteUserToOrganization.execute({
    organizationId: TEST_ORG_ID,
    email: `invitee-${inviter.id}@example.com`,
    role: "member",
    inviterUserId: inviter.id,
    inviterRole: "owner",
    inviterPasswordVersion: 0,
  });
};

/** Whether the link in an invite email names a pending invite, so it can be accepted. */
const pendingInviteFor = async (message: EmailMessage) => {
  const token = decodeURIComponent(
    message.html.match(/token=([^"&<\s]+)/)?.[1] ?? "",
  );
  const count = await models.OrganizationInvite.count({
    where: {
      tokenHash: createHash("sha256").update(token).digest("hex"),
      acceptedAt: null,
    },
  });
  return count === 1;
};

describe("an email whose publish timed out after reaching the broker", () => {
  describe("the verification email", () => {
    const worker = (
      feature: ReturnType<typeof setup>["feature"],
      job: Published,
    ) =>
      feature.sendVerificationEmailHandler.handle(delivered(job), {
        queue: QUEUES.AUTH_SEND_VERIFICATION_EMAIL,
      });

    it("is sent once when the fallback runs first", async () => {
      const { sender, queue, feature } = setup();
      const user = await createUserRow();

      await feature.scheduleEmailVerification.execute({
        userId: user.id,
        reason: "resend",
      });
      await drainBackgroundTasks();
      await worker(feature, queue.published[0]);

      expect(sender.sent).toHaveLength(1);
    });

    it("is sent once when the worker runs first", async () => {
      const { sender, queue, feature } = setup();
      queue.beforeTimeout = (job) => worker(feature, job);
      const user = await createUserRow();

      await feature.scheduleEmailVerification.execute({
        userId: user.id,
        reason: "resend",
      });
      await drainBackgroundTasks();

      expect(sender.sent).toHaveLength(1);
    });
  });

  describe("the password-reset email", () => {
    const worker = (
      feature: ReturnType<typeof setup>["feature"],
      job: Published,
    ) =>
      feature.sendPasswordResetEmailHandler.handle(delivered(job), {
        queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL,
      });

    it("is sent once when the fallback runs first", async () => {
      const { sender, queue, feature } = setup();
      const user = await createUserRow();

      await feature.requestPasswordReset.execute({ email: user.email });
      await worker(feature, queue.published[0]);

      expect(sender.sent).toHaveLength(1);
    });

    it("is sent once when the worker runs first", async () => {
      const { sender, queue, feature } = setup();
      queue.beforeTimeout = (job) => worker(feature, job);
      const user = await createUserRow();

      await feature.requestPasswordReset.execute({ email: user.email });

      expect(sender.sent).toHaveLength(1);
    });
  });

  describe("the invite email", () => {
    const worker = (
      feature: ReturnType<typeof setup>["feature"],
      job: Published,
    ) =>
      feature.sendInviteEmailHandler.handle(delivered(job), {
        queue: QUEUES.AUTH_SEND_INVITE_EMAIL,
      });

    it("is sent once when the fallback runs first", async () => {
      const { sender, queue, feature } = setup();

      await invite(feature);
      await worker(feature, queue.published[0]);

      expect(sender.sent).toHaveLength(1);
    });

    it("is sent once when the worker runs first", async () => {
      const { sender, queue, feature } = setup();
      queue.beforeTimeout = (job) => worker(feature, job);

      await invite(feature);

      expect(sender.sent).toHaveLength(1);
    });

    // #376 Z60: the worker had sent the link when the fallback's own run failed, and the
    // request then deleted the invite the link names.
    it("keeps the link the worker sent when the fallback cannot run", async () => {
      const { sender, queue, feature } = setup();
      queue.beforeTimeout = async (job) => {
        await worker(feature, job);
        jest
          .spyOn(SequelizeMessageIdempotency.prototype, "runOnce")
          .mockRejectedValueOnce(new Error("connection lost"));
      };

      await expect(invite(feature)).rejects.toThrow("connection lost");

      expect(sender.sent).toHaveLength(1);
      expect(await pendingInviteFor(sender.sent[0])).toBe(true);
    });
  });

  // credential-changes D-05 (AC-11). The request publishes the confirmation
  // and the notice; both time out here, so each falls back.
  describe("the email-change confirmation", () => {
    const worker = (
      feature: ReturnType<typeof setup>["feature"],
      job: Published,
    ) =>
      feature.sendEmailChangeEmailHandler.handle(delivered(job), {
        queue: QUEUES.AUTH_SEND_EMAIL_CHANGE_EMAIL,
      });

    const confirmations = (sender: RecordingEmailSender, to: string) =>
      sender.sent.filter((message) => message.to === to);

    const request = async (feature: ReturnType<typeof setup>["feature"]) => {
      const user = await createUserRow({ password: "Current1!" });
      const email = `moved-${user.id}@example.com`;
      await feature.requestEmailChange.execute({
        userId: user.id,
        callerSessionId: null,
        currentPassword: "Current1!",
        email,
      });
      await drainBackgroundTasks();
      return email;
    };

    const confirmationJob = (queue: TimedOutQueue) =>
      queue.published.find(
        ({ options }) => options.routingKey === "auth.send-email-change-email",
      )!;

    it("is sent once when the fallback runs first", async () => {
      const { sender, queue, feature } = setup();

      const email = await request(feature);
      await worker(feature, confirmationJob(queue));

      expect(confirmations(sender, email)).toHaveLength(1);
    });

    it("is sent once when the worker runs first", async () => {
      const { sender, queue, feature } = setup();
      queue.beforeTimeout = async (job) => {
        if (job.options.routingKey === "auth.send-email-change-email") {
          await worker(feature, job);
        }
      };

      const email = await request(feature);

      expect(confirmations(sender, email)).toHaveLength(1);
    });
  });

  describe("an account notice", () => {
    const worker = (
      feature: ReturnType<typeof setup>["feature"],
      job: Published,
    ) =>
      feature.sendAccountNoticeHandler.handle(delivered(job), {
        queue: QUEUES.AUTH_SEND_ACCOUNT_NOTICE,
      });

    it("is sent once when the fallback runs first", async () => {
      const { sender, queue, feature } = setup();
      const user = await createUserRow();

      await feature.scheduleAccountNotice.execute({
        userId: user.id,
        notice: "password_changed",
      });
      await drainBackgroundTasks();
      await worker(feature, queue.published[0]);

      expect(sender.sent).toHaveLength(1);
    });

    it("is sent once when the worker runs first", async () => {
      const { sender, queue, feature } = setup();
      queue.beforeTimeout = (job) => worker(feature, job);
      const user = await createUserRow();

      await feature.scheduleAccountNotice.execute({
        userId: user.id,
        notice: "password_changed",
      });
      await drainBackgroundTasks();

      expect(sender.sent).toHaveLength(1);
    });
  });

  // ADR-0105 (X62 of 2026-11-29). The fallback commits the job, then sends holding no
  // connection; a send that fails releases the job, so the copy on the broker is still sent.
  describe("a fallback whose send fails leaves the job to the worker", () => {
    it("sends the verification email once, from the worker", async () => {
      const { sender, queue, feature } = setup();
      sender.failNext = 1;
      const user = await createUserRow();

      await feature.scheduleEmailVerification.execute({
        userId: user.id,
        reason: "resend",
      });
      await drainBackgroundTasks();
      expect(await committedJob(queue.published[0])).toBe(0);
      await feature.sendVerificationEmailHandler.handle(
        delivered(queue.published[0]),
        { queue: QUEUES.AUTH_SEND_VERIFICATION_EMAIL },
      );

      expect(sender.sent).toHaveLength(1);
    });

    it("sends the password-reset email once, from the worker", async () => {
      const { sender, queue, feature } = setup();
      sender.failNext = 1;
      const user = await createUserRow();

      await expect(
        feature.requestPasswordReset.execute({ email: user.email }),
      ).rejects.toThrow("provider down");
      expect(await committedJob(queue.published[0])).toBe(0);
      await feature.sendPasswordResetEmailHandler.handle(
        delivered(queue.published[0]),
        { queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL },
      );

      expect(sender.sent).toHaveLength(1);
    });

    // The request fails, and the invite stays: a re-invite replaces it (ADR-0093), so
    // nothing has to delete it. Deleting it killed the link of any copy sent meanwhile
    // (#376 Z60).
    it("fails the invite's request, and sends the email once, from the worker", async () => {
      const { sender, queue, feature } = setup();
      sender.failNext = 1;

      await expect(invite(feature)).rejects.toThrow("provider down");
      expect(await committedJob(queue.published[0])).toBe(0);
      await feature.sendInviteEmailHandler.handle(
        delivered(queue.published[0]),
        { queue: QUEUES.AUTH_SEND_INVITE_EMAIL },
      );

      expect(sender.sent).toHaveLength(1);
      expect(await pendingInviteFor(sender.sent[0])).toBe(true);
    });

    it("sends the email-change confirmation once, from the worker", async () => {
      const { sender, queue, feature } = setup();
      const user = await createUserRow({ password: "Current1!" });
      const email = `moved-${user.id}@example.com`;
      // The confirmation is the first send; the notice to the old address goes after it.
      sender.failNext = 1;

      await feature.requestEmailChange.execute({
        userId: user.id,
        callerSessionId: null,
        currentPassword: "Current1!",
        email,
      });
      await drainBackgroundTasks();
      const job = queue.published.find(
        ({ options }) => options.routingKey === "auth.send-email-change-email",
      )!;
      expect(await committedJob(job)).toBe(0);
      await feature.sendEmailChangeEmailHandler.handle(delivered(job), {
        queue: QUEUES.AUTH_SEND_EMAIL_CHANGE_EMAIL,
      });

      expect(sender.sent.filter((m) => m.to === email)).toHaveLength(1);
    });

    it("sends an account notice once, from the worker", async () => {
      const { sender, queue, feature } = setup();
      sender.failNext = 1;
      const user = await createUserRow();

      await feature.scheduleAccountNotice.execute({
        userId: user.id,
        notice: "password_changed",
      });
      await drainBackgroundTasks();
      expect(await committedJob(queue.published[0])).toBe(0);
      await feature.sendAccountNoticeHandler.handle(
        delivered(queue.published[0]),
        { queue: QUEUES.AUTH_SEND_ACCOUNT_NOTICE },
      );

      expect(sender.sent).toHaveLength(1);
    });
  });

  // #378, ADR-0108: the worker takes its copy while the fallback is still sending. The
  // copy is retried, never acked, so the email is sent whichever way the send ends.
  describe("a copy the worker takes during the fallback's send", () => {
    const worker = (
      feature: ReturnType<typeof setup>["feature"],
      job: Published,
    ) =>
      feature.sendPasswordResetEmailHandler.handle(delivered(job), {
        queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL,
      });

    const duringFirstSend = (
      sender: RecordingEmailSender,
      run: () => Promise<unknown>,
    ) => {
      const seen: unknown[] = [];
      sender.onSend = async () => {
        if (seen.length > 0) return;
        seen.push(
          await run().then(
            () => "acked",
            (e: unknown) => e,
          ),
        );
      };
      return seen;
    };

    it("is sent by the worker's retry when the fallback's send fails", async () => {
      const { sender, queue, feature } = setup();
      sender.failNext = 1;
      const seen = duringFirstSend(sender, () =>
        worker(feature, queue.published[0]),
      );
      const user = await createUserRow();

      await expect(
        feature.requestPasswordReset.execute({ email: user.email }),
      ).rejects.toThrow("provider down");
      expect(seen).toHaveLength(1);
      expect(seen[0]).toBeInstanceOf(SendInFlightError);
      expect(sender.sent).toHaveLength(0);

      await worker(feature, queue.published[0]);

      expect(sender.sent).toHaveLength(1);
    });

    it("is sent once when the fallback's send succeeds", async () => {
      const { sender, queue, feature } = setup();
      const seen = duringFirstSend(sender, () =>
        worker(feature, queue.published[0]),
      );
      const user = await createUserRow();

      await feature.requestPasswordReset.execute({ email: user.email });
      expect(seen[0]).toBeInstanceOf(SendInFlightError);

      await worker(feature, queue.published[0]);

      expect(sender.sent).toHaveLength(1);
    });
  });

  // ADR-0105 (X62), review L4: the property itself. While the provider is called, no
  // connection to this database sits idle in a transaction; on dev each of these held one.
  // Integration runs in band, so no other test's transaction is counted.
  describe("holds no transaction open while the provider is called", () => {
    const fallbacks: [
      string,
      (feature: ReturnType<typeof setup>["feature"]) => Promise<unknown>,
    ][] = [
      [
        "verification",
        async (feature) => {
          const user = await createUserRow();
          await feature.scheduleEmailVerification.execute({
            userId: user.id,
            reason: "resend",
          });
        },
      ],
      [
        "password reset",
        async (feature) => {
          const user = await createUserRow();
          await feature.requestPasswordReset.execute({ email: user.email });
        },
      ],
      [
        "invite",
        async (feature) => {
          const inviter = await createUserRow();
          await feature.inviteUserToOrganization.execute({
            organizationId: TEST_ORG_ID,
            email: `invitee-${inviter.id}@example.com`,
            role: "member",
            inviterUserId: inviter.id,
            inviterRole: "owner",
            inviterPasswordVersion: 0,
          });
        },
      ],
      [
        "email change",
        async (feature) => {
          const user = await createUserRow({ password: "Current1!" });
          await feature.requestEmailChange.execute({
            userId: user.id,
            callerSessionId: null,
            currentPassword: "Current1!",
            email: `moved-${user.id}@example.com`,
          });
        },
      ],
      [
        "account notice",
        async (feature) => {
          const user = await createUserRow();
          await feature.scheduleAccountNotice.execute({
            userId: user.id,
            notice: "password_changed",
          });
        },
      ],
    ];

    it.each(fallbacks)("the %s fallback", async (_name, run) => {
      const { sender, feature } = setup();
      const open: number[] = [];
      sender.onSend = async () => {
        open.push(await idleInTransaction());
      };

      await run(feature);
      await drainBackgroundTasks();

      expect(sender.sent.length).toBeGreaterThan(0);
      expect(open).toEqual(open.map(() => 0));
    });
  });

  // ADR-0105 (X62): while the provider is called, the job has committed, so the request
  // holds no connection for the send.
  it("commits a fallback's job before it calls the provider", async () => {
    const { sender, queue, feature } = setup();
    const seen: number[] = [];
    sender.onSend = async () => {
      seen.push(await committedJob(queue.published[0]));
    };
    const user = await createUserRow();

    await feature.requestPasswordReset.execute({ email: user.email });

    expect(seen).toEqual([1]);
    expect(sender.sent).toHaveLength(1);
  });
});
