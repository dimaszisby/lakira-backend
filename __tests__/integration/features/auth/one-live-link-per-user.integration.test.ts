import { createHash, randomUUID } from "node:crypto";
import { buildWiredAuthFeature } from "@/composition/auth.js";
import type {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import { EmailVerificationTokenRepositorySequelize } from "@/features/auth/infrastructure/persistence/EmailVerificationTokenRepositorySequelize.js";
import { PasswordResetTokenRepositorySequelize } from "@/features/auth/infrastructure/persistence/PasswordResetTokenRepositorySequelize.js";
import { models } from "@/infrastructure/db/models.js";
import { QUEUES } from "@/shared/application/messaging/job-routes.js";
import type { IncomingMessage } from "@/shared/application/ports/MessageHandlerPort.js";
import { createUserRow } from "../../helpers/db-fixtures.js";
import {
  createGate,
  openEveryGate,
  untilALockIsWaitedFor,
} from "../../helpers/gate.js";

/**
 * #392 Q64 and #415 (ADR-0117's note of 2026-12-24). Issuing a reset or verification
 * link voids the user's earlier ones, then adds its own. Two at once each voided nothing
 * the other had added, so both links worked. And both took the user's links before the
 * user's row, which their insert references, where a confirmed email change takes the
 * row first: Postgres ended one of the two with 40P01. Now the row is locked first.
 */
class RecordingEmailSender implements EmailSender {
  sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }
}

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const job = (userId: string): IncomingMessage => ({
  content: Buffer.from(JSON.stringify({ userId })),
  properties: { messageId: randomUUID() },
});

const inAnHour = () => new Date(Date.now() + 60 * 60 * 1000);

let sender: RecordingEmailSender;
let feature: ReturnType<typeof buildWiredAuthFeature>;

beforeEach(() => {
  sender = new RecordingEmailSender();
  feature = buildWiredAuthFeature({ emailSender: sender });
});

afterEach(() => {
  openEveryGate();
  jest.restoreAllMocks();
});

type Target = { id: string; email: string };

const KINDS = {
  reset: {
    /** Runs the first void as it is, then holds its caller at `gate`. */
    holdFirstVoid: (gate: ReturnType<typeof createGate>) => {
      const { prototype } = PasswordResetTokenRepositorySequelize;
      const real = prototype.invalidateAllForUser;
      jest
        .spyOn(prototype, "invalidateAllForUser")
        .mockImplementationOnce(async function (
          this: PasswordResetTokenRepositorySequelize,
          ...args
        ) {
          await real.apply(this, args);
          await gate.pass();
        });
    },
    inProcess: (user: Target) =>
      feature.requestPasswordReset.execute({ email: user.email }),
    inTheWorker: (user: Target) =>
      feature.sendPasswordResetEmailHandler.handle(job(user.id), {
        queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL,
      }),
    addLink: (userId: string) =>
      models.PasswordResetToken.create({
        userId,
        tokenHash: sha256(randomUUID()),
        expiresAt: inAnHour(),
      }),
    liveHashes: async (userId: string) =>
      (
        await models.PasswordResetToken.findAll({
          where: { userId, usedAt: null },
        })
      ).map((row) => row.tokenHash),
  },
  verification: {
    holdFirstVoid: (gate: ReturnType<typeof createGate>) => {
      const { prototype } = EmailVerificationTokenRepositorySequelize;
      const real = prototype.revokeAllForUser;
      jest
        .spyOn(prototype, "revokeAllForUser")
        .mockImplementationOnce(async function (
          this: EmailVerificationTokenRepositorySequelize,
          ...args
        ) {
          await real.apply(this, args);
          await gate.pass();
        });
    },
    inProcess: (user: Target) =>
      feature.requestEmailVerification.execute({ userId: user.id }),
    inTheWorker: (user: Target) =>
      feature.sendVerificationEmailHandler.handle(job(user.id), {
        queue: QUEUES.AUTH_SEND_VERIFICATION_EMAIL,
      }),
    addLink: (userId: string) =>
      models.EmailVerificationToken.create({
        userId,
        tokenHash: sha256(randomUUID()),
        expiresAt: inAnHour(),
      }),
    liveHashes: async (userId: string) =>
      (
        await models.EmailVerificationToken.findAll({
          where: { userId, usedAt: null },
        })
      ).map((row) => row.tokenHash),
  },
} as const;

const PATHS = [
  ["reset", "inProcess"],
  ["reset", "inTheWorker"],
  ["verification", "inProcess"],
  ["verification", "inTheWorker"],
] as const;

describe("a user has one live link of a kind (#392 Q64)", () => {
  it.each(PATHS)(
    "when two %s links are asked for at once, %s",
    async (...p) => {
      const kind = KINDS[p[0]];
      const issue = kind[p[1]];
      const user = await createUserRow();
      const gate = createGate();
      kind.holdFirstVoid(gate);

      const first = issue(user);
      await gate.reached;
      const second = issue(user);
      // The second waits for the first, or, unlocked, runs to its end.
      await Promise.race([untilALockIsWaitedFor(), second]);
      gate.open();
      await Promise.all([first, second]);

      // Both are emailed; exactly one of the two links works.
      expect(sender.sent).toHaveLength(2);
      const live = await kind.liveHashes(user.id);
      expect(live).toHaveLength(1);
      const emailed = sender.sent.map((message) =>
        sha256(
          decodeURIComponent(message.text.match(/[?&]token=([^&\s"]+)/)![1]),
        ),
      );
      expect(emailed).toContain(live[0]);
    },
  );
});

describe("a link is issued while an email change is confirmed (#415)", () => {
  it.each(PATHS)("neither deadlocks: %s, %s", async (...p) => {
    const kind = KINDS[p[0]];
    const user = await createUserRow();
    // A link both sides void: the row the cycle ran through.
    await kind.addLink(user.id);
    const rawToken = randomUUID();
    const newEmail = `moved-${user.id}@example.com`;
    await models.EmailChangeToken.create({
      userId: user.id,
      newEmail,
      oldEmail: user.email,
      passwordVersion: 0,
      tokenHash: sha256(rawToken),
      expiresAt: inAnHour(),
    });
    const gate = createGate();
    kind.holdFirstVoid(gate);

    const issued = kind[p[1]](user);
    await gate.reached;
    const confirmed = feature.confirmEmailChange.execute({ token: rawToken });
    await Promise.race([untilALockIsWaitedFor(), confirmed]);
    gate.open();

    expect(await Promise.allSettled([issued, confirmed])).toEqual([
      expect.objectContaining({ status: "fulfilled" }),
      expect.objectContaining({ status: "fulfilled" }),
    ]);
    expect((await models.User.findByPk(user.id))!.email).toBe(newEmail);
    // Sent to the old address, so the confirmation ends it (credential-changes D-11).
    expect(await kind.liveHashes(user.id)).toEqual([]);
  });
});
