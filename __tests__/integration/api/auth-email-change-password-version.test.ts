import sequelize from "@/config/db.js";
import { buildAuthFeature } from "@/features/auth/feature.js";
import {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import type { PasswordHasher } from "@/features/auth/application/ports/PasswordHasher.js";
import { ChangePassword } from "@/features/auth/application/use-cases/ChangePassword.js";
import type { ConfirmCurrentPassword } from "@/features/auth/application/use-cases/ConfirmCurrentPassword.js";
import { IssueRefreshToken } from "@/features/auth/application/use-cases/IssueRefreshToken.js";
import { ResetPassword } from "@/features/auth/application/use-cases/ResetPassword.js";
import type { ScheduleAccountNotice } from "@/features/auth/application/use-cases/ScheduleAccountNotice.js";
import { EmailChangeTokenRepositorySequelize } from "@/features/auth/infrastructure/persistence/EmailChangeTokenRepositorySequelize.js";
import { PasswordResetTokenRepositorySequelize } from "@/features/auth/infrastructure/persistence/PasswordResetTokenRepositorySequelize.js";
import { RefreshTokenRepositorySequelize } from "@/features/auth/infrastructure/persistence/RefreshTokenRepositorySequelize.js";
import { UserRepositorySequelize } from "@/features/auth/infrastructure/persistence/UserRepositorySequelize.js";
import { BcryptPasswordHasher } from "@/features/auth/infrastructure/providers/BcryptPasswordHasher.js";
import { LinkTokenCrypto } from "@/features/auth/infrastructure/providers/LinkTokenCrypto.js";
import { RefreshTokenCrypto } from "@/features/auth/infrastructure/providers/RefreshTokenCrypto.js";
import { models } from "@/infrastructure/db/models.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
import { appWith } from "../helpers/app-with.js";
import {
  createGate,
  openEveryGate,
  untilALockIsWaitedFor,
} from "../helpers/gate.js";
import { authHeader, buildUserPayload } from "../helpers/test-utils.js";

/**
 * ADR-0125. A pending email change carries the version of the password it was asked
 * for with, and only a user still at that version may confirm it: a password change or
 * reset ends every email change requested before it, whichever of the two commits first.
 */

const NEW_PASSWORD = "BrandNewPass123!";

class CapturingEmailSender implements EmailSender {
  public messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
  }
}

/** The real hasher; the next comparison waits at `gate`, once it has its answer. */
class HeldHasher implements PasswordHasher {
  private inner = new BcryptPasswordHasher();
  gate: ReturnType<typeof createGate> | null = null;

  hash(raw: string): Promise<string> {
    return this.inner.hash(raw);
  }

  async compare(raw: string, hashed: string): Promise<boolean> {
    const result = await this.inner.compare(raw, hashed);
    const gate = this.gate;
    this.gate = null;
    await gate?.pass();
    return result;
  }
}

let sender: CapturingEmailSender;
let hasher: HeldHasher;
let api: ReturnType<typeof appWith>;

beforeEach(() => {
  sender = new CapturingEmailSender();
  hasher = new HeldHasher();
  api = appWith({
    auth: buildAuthFeature({ emailSender: sender, passwordHasher: hasher }),
  });
});

afterEach(openEveryGate);

const registered = async () => {
  const payload = buildUserPayload();
  const res = await api.post("/api/v1/auth/register").send(payload);
  expect(res.status).toBe(201);
  const userId = res.body.data.user.id as string;
  const membership = await models.Membership.findOne({ where: { userId } });
  return {
    payload,
    accessToken: res.body.data.token as string,
    userId,
    organizationId: membership!.organizationId,
  };
};

const newAddress = () => `changed-${Date.now()}-${Math.random()}@example.com`;

const changeEmail = (accessToken: string, password: string, email: string) =>
  api
    .post("/api/v1/auth/change-email")
    .set("Authorization", authHeader(accessToken))
    .send({ currentPassword: password, email });

const tokenSentTo = (address: string, subject: RegExp) => {
  const text = sender.messages
    .filter((m) => m.to === address && subject.test(m.subject))
    .at(-1)?.text;
  const token = text?.match(/[?&]token=([^&\s"]+)/)?.[1];
  if (!token) throw new Error("no link sent");
  return decodeURIComponent(token);
};

const confirm = (token: string) =>
  api.post("/api/v1/auth/confirm-email-change").send({ token });

const emailOf = async (userId: string) =>
  (await models.User.findByPk(userId))!.email;

/** Ends sessions as the real repository does, then waits, before the password is saved. */
const heldSessions = (gate: ReturnType<typeof createGate>) => {
  class HeldRefreshTokens extends RefreshTokenRepositorySequelize {
    override async revokeAllForUser(
      ...args: Parameters<RefreshTokenRepositorySequelize["revokeAllForUser"]>
    ) {
      await super.revokeAllForUser(...args);
      await gate.pass();
    }
  }
  return new HeldRefreshTokens();
};

const noNotice = {
  execute: async () => undefined,
} as unknown as ScheduleAccountNotice;

describe("an email change ends with the password it was asked for with (ADR-0125)", () => {
  it("is refused when the password changed after it was checked, and stores nothing", async () => {
    const { payload, accessToken, userId } = await registered();
    const target = newAddress();
    const gate = createGate();
    hasher.gate = gate;
    const request = changeEmail(accessToken, payload.password, target).then(
      (res) => res,
    );
    await gate.reached;

    const changed = await api
      .post("/api/v1/auth/change-password")
      .set("Authorization", authHeader(accessToken))
      .send({
        currentPassword: payload.password,
        password: NEW_PASSWORD,
        passwordConfirmation: NEW_PASSWORD,
      });
    expect(changed.status).toBe(200);
    gate.open();
    const refused = await request;
    await drainBackgroundTasks();

    expect(refused.status).toBe(400);
    expect(refused.body.errors).toEqual([
      expect.objectContaining({ field: "currentPassword" }),
    ]);
    expect(await models.EmailChangeToken.count({ where: { userId } })).toBe(0);
    expect(sender.messages.some((m) => m.to === target)).toBe(false);
  });

  it("cannot be confirmed once a password change that was already running commits", async () => {
    const { payload, accessToken, userId, organizationId } = await registered();
    const target = newAddress();
    const gate = createGate();
    const users = new UserRepositorySequelize();
    const change = new ChangePassword(
      users,
      new PasswordResetTokenRepositorySequelize(),
      heldSessions(gate),
      new BcryptPasswordHasher(),
      new IssueRefreshToken(
        new RefreshTokenRepositorySequelize(),
        new RefreshTokenCrypto(),
        { unusedDays: 14, totalDays: 30 },
      ),
      { execute: async () => undefined } as unknown as ConfirmCurrentPassword,
      new SequelizeTransactionPort(),
      new EmailChangeTokenRepositorySequelize(),
      noNotice,
    ).execute({
      userId,
      organizationId,
      callerSessionId: null,
      currentPassword: payload.password,
      password: NEW_PASSWORD,
    });
    await gate.reached;

    const requested = await changeEmail(accessToken, payload.password, target);
    expect(requested.status).toBe(202);
    await drainBackgroundTasks();
    gate.open();
    await change;

    expect((await confirm(tokenSentTo(target, /Confirm/))).status).toBe(400);
    expect(await emailOf(userId)).toBe(payload.email);
  });

  it("cannot be confirmed once a password reset that was already running commits", async () => {
    const { payload, accessToken, userId } = await registered();
    const target = newAddress();
    await api
      .post("/api/v1/auth/forgot-password")
      .send({ email: payload.email })
      .expect(200);
    await drainBackgroundTasks();
    const gate = createGate();
    const reset = new ResetPassword(
      new UserRepositorySequelize(),
      new PasswordResetTokenRepositorySequelize(),
      new BcryptPasswordHasher(),
      heldSessions(gate),
      new SequelizeTransactionPort(),
      new EmailChangeTokenRepositorySequelize(),
      noNotice,
      new LinkTokenCrypto(),
      { reserve: async () => {}, reset: async () => {} },
    ).execute({
      token: tokenSentTo(payload.email, /reset/i),
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });
    await gate.reached;

    const requested = await changeEmail(accessToken, payload.password, target);
    expect(requested.status).toBe(202);
    await drainBackgroundTasks();
    gate.open();
    await reset;

    expect((await confirm(tokenSentTo(target, /Confirm/))).status).toBe(400);
    expect(await emailOf(userId)).toBe(payload.email);
  });

  it("waits for a password write in progress before it is confirmed, and is refused", async () => {
    const { payload, accessToken, userId } = await registered();
    const target = newAddress();
    await changeEmail(accessToken, payload.password, target).expect(202);
    await drainBackgroundTasks();
    const token = tokenSentTo(target, /Confirm/);

    const writing = await sequelize.transaction();
    let pending;
    try {
      await models.User.increment("passwordVersion", {
        by: 1,
        where: { id: userId },
        transaction: writing,
      });
      pending = confirm(token).then((res) => res);
      await untilALockIsWaitedFor();
      await writing.commit();
    } catch (error) {
      await writing.rollback();
      throw error;
    }

    expect((await pending).status).toBe(400);
    expect(await emailOf(userId)).toBe(payload.email);
  });

  it("is confirmed by a user whose password changed before it was asked for", async () => {
    const { payload, accessToken, userId } = await registered();
    const target = newAddress();
    await api
      .post("/api/v1/auth/change-password")
      .set("Authorization", authHeader(accessToken))
      .send({
        currentPassword: payload.password,
        password: NEW_PASSWORD,
        passwordConfirmation: NEW_PASSWORD,
      })
      .expect(200);
    await changeEmail(accessToken, NEW_PASSWORD, target).expect(202);
    await drainBackgroundTasks();

    expect((await confirm(tokenSentTo(target, /Confirm/))).status).toBe(200);
    expect(await emailOf(userId)).toBe(target);
  });
});
