import { randomUUID } from "crypto";
import { QueryTypes } from "sequelize";
import { buildWiredAuthFeature } from "@/composition/auth.js";
import type {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import type { IncomingMessage } from "@/shared/application/ports/MessageHandlerPort.js";
import { QUEUES } from "@/shared/application/messaging/job-routes.js";
import { SendInFlightError } from "@/shared/application/errors/SendInFlightError.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
import { models, sequelize } from "@/infrastructure/db/models.js";
import { TEST_ORG_ID, createUserRow } from "../helpers/db-fixtures.js";

/**
 * ADR-0108 (#310, X62 of 2026-12-04). A worker's email job commits its writes and its
 * record, pending, then sends holding no connection, then marks the record complete.
 * Sending inside the job's transaction held the user's rows for the send: with a reset
 * link live, a password change for that user waited 8.9 s behind a 9 s send.
 */
class GatedEmailSender implements EmailSender {
  sent: EmailMessage[] = [];
  private gate: Promise<void> | null = null;
  private open: (() => void) | null = null;
  private reached: (() => void) | null = null;
  /** Resolves once a send is waiting at the gate. */
  waiting: Promise<void> = Promise.resolve();
  /** Runs at the start of each send, while the caller waits on it. */
  onSend: () => Promise<void> = async () => undefined;

  /** The next send waits until `release` is called. */
  hold(): void {
    this.gate = new Promise((resolve) => {
      this.open = resolve;
    });
    this.waiting = new Promise((resolve) => {
      this.reached = resolve;
    });
  }

  release(): void {
    this.open?.();
  }

  async send(message: EmailMessage): Promise<void> {
    await this.onSend();
    const gate = this.gate;
    if (gate) {
      this.gate = null;
      this.reached?.();
      await gate;
    }
    this.sent.push(message);
  }
}

const delivered = (payload: object, messageId: string): IncomingMessage => ({
  content: Buffer.from(JSON.stringify(payload)),
  properties: { messageId },
});

/** Connections to this database holding a transaction open while doing nothing. */
const idleInTransaction = async () => {
  const [row] = await sequelize.query<{ n: string }>(
    `SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND state LIKE 'idle in transaction%'`,
    { type: QueryTypes.SELECT },
  );
  return Number(row!.n);
};

/** Resolves "timed out" if `work` takes longer than `ms`. */
const within = <T>(work: Promise<T>, ms: number) =>
  Promise.race([
    work.then(() => "done" as const),
    new Promise<"timed out">((resolve) =>
      setTimeout(() => resolve("timed out"), ms),
    ),
  ]);

const setup = () => {
  const sender = new GatedEmailSender();
  const feature = buildWiredAuthFeature({ emailSender: sender });
  return { sender, feature };
};

describe("a worker's email job sends after its transaction commits", () => {
  // The audit's case: with a reset link live, the job's invalidation and the change's
  // write the same row, and on dev the change waited for the whole send.
  it("lets a password change for the user finish while a reset job is sending", async () => {
    const { sender, feature } = setup();
    const user = await createUserRow({ password: "Current1!" });
    await models.PasswordResetToken.create({
      userId: user.id,
      tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    });
    sender.hold();

    const job = feature.sendPasswordResetEmailHandler.handle(
      delivered({ userId: user.id }, randomUUID()),
      { queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL },
    );
    await sender.waiting;

    const change = feature.changePassword.execute({
      userId: user.id,
      organizationId: TEST_ORG_ID,
      callerSessionId: null,
      currentPassword: "Current1!",
      password: "BrandNew1!",
    });
    // The gate stays shut until release(), so on dev the change never finished; the
    // window only has to be clear of a cold start (review M3).
    const outcome = await within(change, 20_000);

    sender.release();
    await job;
    await change;
    await drainBackgroundTasks();

    expect(outcome).toBe("done");
    // The change's own account notice goes through the same sender.
    expect(
      sender.sent.filter(({ subject }) => /^Reset your /.test(subject)),
    ).toHaveLength(1);
  });

  // ADR-0077's property, now for the send as well: no connection sits in a transaction.
  it.each([
    ["verification", QUEUES.AUTH_SEND_VERIFICATION_EMAIL],
    ["password reset", QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL],
  ] as const)(
    "holds no transaction open while the %s job calls the provider",
    async (name, queue) => {
      const { sender, feature } = setup();
      const user = await createUserRow();
      const open: number[] = [];
      sender.onSend = async () => {
        open.push(await idleInTransaction());
      };
      const handler =
        name === "verification"
          ? feature.sendVerificationEmailHandler
          : feature.sendPasswordResetEmailHandler;

      await handler.handle(delivered({ userId: user.id }, randomUUID()), {
        queue,
      });

      expect(open).toEqual([0]);
      expect(sender.sent).toHaveLength(1);
    },
  );

  it("marks the job's record complete once its email went out", async () => {
    const { feature } = setup();
    const user = await createUserRow();
    const messageId = randomUUID();

    await feature.sendPasswordResetEmailHandler.handle(
      delivered({ userId: user.id }, messageId),
      { queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL },
    );

    const record = await models.ProcessedMessage.findOne({
      where: { messageId },
    });
    expect(record?.completedAt).toBeInstanceOf(Date);
  });

  // The crash case: a worker killed between its commit and its send left the record
  // pending. Its redelivery is retried while the bound runs, then runs the job again.
  it("sends a dead sender's job once its bound has passed", async () => {
    const { sender, feature } = setup();
    const user = await createUserRow();
    const messageId = randomUUID();
    await models.ProcessedMessage.create({
      messageId,
      queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL,
      completedAt: null,
    });
    const redeliver = () =>
      feature.sendPasswordResetEmailHandler.handle(
        delivered({ userId: user.id }, messageId),
        { queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL },
      );

    await expect(redeliver()).rejects.toBeInstanceOf(SendInFlightError);
    expect(sender.sent).toHaveLength(0);

    await sequelize.query(
      `UPDATE processed_messages SET processed_at = NOW() - INTERVAL '1 hour'
        WHERE message_id = :messageId`,
      { replacements: { messageId } },
    );
    await redeliver();

    expect(sender.sent).toHaveLength(1);
  });

  // A failed send releases the record, and the consumer's retry sends.
  it("runs the job again after its send failed", async () => {
    const { sender, feature } = setup();
    const user = await createUserRow();
    const messageId = randomUUID();
    let fail = true;
    sender.onSend = async () => {
      if (fail) {
        fail = false;
        throw new Error("provider down");
      }
    };
    const deliver = () =>
      feature.sendPasswordResetEmailHandler.handle(
        delivered({ userId: user.id }, messageId),
        { queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL },
      );

    await expect(deliver()).rejects.toThrow("provider down");
    await deliver();

    expect(sender.sent).toHaveLength(1);
  });
});
