import {
  authHeader,
  buildUserPayload,
  sessionCookieOf,
} from "../helpers/test-utils.js";
import { appWith } from "../helpers/app-with.js";
import { buildAuthFeature } from "@/features/auth/feature.js";
import {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import type { LockoutRedisClient } from "@/features/auth/infrastructure/providers/attemptCounter.js";
import { models } from "@/infrastructure/db/models.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";

/**
 * #309 (audit 2026-11-14, Y7), kit `credential-changes`, Phase 1: the password
 * leaves `PUT /auth/profile` for `POST /auth/change-password`, which asks for the
 * current one (D-01) and bounds wrong guesses (D-04), per session since ADR-0148. AC-1 to AC-5.
 * Phase 2: the pending email change (D-02, D-05, D-09). AC-6 to AC-10.
 */

const NEW_PASSWORD = "BrandNewPass123!";

class CapturingEmailSender implements EmailSender {
  public messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
  }
}

/** The counters' store, in memory, so the 429 path runs without a Redis server. */
class InMemoryLockoutRedis implements LockoutRedisClient {
  readonly isReady = true;
  private counts = new Map<string, number>();

  async set(key: string, value: string, options: { EX: number; NX: true }) {
    if (options.NX && this.counts.has(key)) return null;
    this.counts.set(key, Number(value));
    return "OK";
  }
  async incr(key: string) {
    const next = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, next);
    return next;
  }
  async expire() {
    return true;
  }
  async ttl(key: string) {
    return this.counts.has(key) ? 900 : -2;
  }
  async del(key: string | string[]) {
    for (const k of Array.isArray(key) ? key : [key]) this.counts.delete(k);
    return 1;
  }
}

let sender: CapturingEmailSender;
let api: ReturnType<typeof appWith>;

beforeEach(() => {
  sender = new CapturingEmailSender();
  api = appWith({
    auth: buildAuthFeature({
      emailSender: sender,
      lockoutRedis: new InMemoryLockoutRedis(),
    }),
  });
});

const registered = async () => {
  const payload = buildUserPayload();
  const res = await api.post("/api/v1/auth/register").send(payload);
  expect(res.status).toBe(201);
  return { payload, accessToken: res.body.data.token as string };
};

const changePassword = (accessToken: string, body: Record<string, unknown>) =>
  api
    .post("/api/v1/auth/change-password")
    .set("Authorization", authHeader(accessToken))
    .send(body);

const login = (email: string, password: string) =>
  api.post("/api/v1/auth/login").send({ email, password });

describe("PUT /auth/profile refuses the credentials (AC-1)", () => {
  it.each([
    ["password", { password: NEW_PASSWORD }, /change-password/],
    ["email", { email: "elsewhere@example.com" }, /change-email/],
  ])(
    "a body carrying %s answers 400 on that field, and changes nothing",
    async (field, body, message) => {
      const { payload, accessToken } = await registered();

      const res = await api
        .put("/api/v1/auth/profile")
        .set("Authorization", authHeader(accessToken))
        .send(body);

      expect(res.status).toBe(400);
      expect(res.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field,
            message: expect.stringMatching(message),
          }),
        ]),
      );
      const user = await models.User.findOne({
        where: { email: payload.email },
      });
      expect(user).not.toBeNull();
      expect((await login(payload.email, payload.password)).status).toBe(200);
    },
  );

  it("still changes the username and the visibility", async () => {
    const { accessToken } = await registered();
    const username = `renamed${Date.now()}`;

    const res = await api
      .put("/api/v1/auth/profile")
      .set("Authorization", authHeader(accessToken))
      .send({ username, isPublicProfile: false });

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      username,
      isPublicProfile: false,
    });
  });
});

describe("POST /auth/change-password (AC-2, AC-3)", () => {
  it("with the current password: 200, a new cookie, and the new password logs in", async () => {
    const { payload, accessToken } = await registered();

    const res = await changePassword(accessToken, {
      currentPassword: payload.password,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });

    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]).toEqual(
      expect.arrayContaining([expect.stringMatching(/_refresh=/)]),
    );
    expect((await login(payload.email, NEW_PASSWORD)).status).toBe(200);
    expect((await login(payload.email, payload.password)).status).toBe(401);
  });

  it("a wrong current password answers 400 on the field, never 401, and changes nothing", async () => {
    const { payload, accessToken } = await registered();

    const res = await changePassword(accessToken, {
      currentPassword: "not-the-password",
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      {
        field: "currentPassword",
        message: "Current password is incorrect",
      },
    ]);
    expect((await login(payload.email, payload.password)).status).toBe(200);
  });

  it("a new password equal to the current one answers 400 on password", async () => {
    const { payload, accessToken } = await registered();

    const res = await changePassword(accessToken, {
      currentPassword: payload.password,
      password: payload.password,
      passwordConfirmation: payload.password,
    });

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: "password" }),
    ]);
  });

  it("a mismatched confirmation answers 400 before anything is checked", async () => {
    const { accessToken } = await registered();

    const res = await changePassword(accessToken, {
      currentPassword: "anything",
      password: NEW_PASSWORD,
      passwordConfirmation: "SomethingElse123!",
    });

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "passwordConfirmation" }),
      ]),
    );
  });

  it("needs a session", async () => {
    const res = await api.post("/api/v1/auth/change-password").send({
      currentPassword: "x",
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });

    expect(res.status).toBe(401);
  });
});

describe("Wrong current passwords are bounded per session (AC-4, ADR-0148)", () => {
  it("after 5 wrong ones the route answers 429 with Retry-After, and login is unaffected", async () => {
    const { payload, accessToken } = await registered();
    const wrong = {
      currentPassword: "not-the-password",
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    };

    for (let i = 0; i < 5; i += 1) {
      expect((await changePassword(accessToken, wrong)).status).toBe(400);
    }

    const blocked = await changePassword(accessToken, {
      ...wrong,
      currentPassword: payload.password,
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("900");

    // A typo in settings never blocks signing in.
    expect((await login(payload.email, payload.password)).status).toBe(200);
  });

  // #469, ADR-0131: ending a session asks for the same proof, so it spends the same count.
  it("ending a session shares the count: 5 wrong ones over the routes block each", async () => {
    const { payload, accessToken } = await registered();
    const signedIn = await login(payload.email, payload.password);
    const cookie = sessionCookieOf(signedIn);
    const { body } = await api
      .get("/api/v1/auth/sessions")
      .set("Authorization", authHeader(accessToken))
      .set("Cookie", cookie);
    const [own, other] = body.data.sessions as { id: string }[];
    const endOne = (currentPassword: string) =>
      api
        .post(`/api/v1/auth/sessions/${other!.id}/end`)
        .set("Authorization", authHeader(accessToken))
        .send({ currentPassword });
    const endOthers = (currentPassword: string) =>
      api
        .post("/api/v1/auth/sessions/end-others")
        .set("Authorization", authHeader(accessToken))
        .set("Cookie", cookie)
        .send({ currentPassword });
    const change = (currentPassword: string) =>
      changePassword(accessToken, {
        currentPassword,
        password: NEW_PASSWORD,
        passwordConfirmation: NEW_PASSWORD,
      });

    for (const attempt of [endOne, endOthers, change, endOne, endOthers]) {
      expect((await attempt("not-the-password")).status).toBe(400);
    }

    for (const attempt of [endOne, endOthers, change]) {
      const blocked = await attempt(payload.password);
      expect(blocked.status).toBe(429);
      expect(blocked.headers["retry-after"]).toBe("900");
    }
    const after = await api
      .get("/api/v1/auth/sessions")
      .set("Authorization", authHeader(accessToken))
      .set("Cookie", cookie);
    expect(
      (after.body.data.sessions as { id: string }[]).map((s) => s.id),
    ).toEqual([own!.id, other!.id]);
  });

  it("parallel guesses cannot outrun the limit: at most 5 are judged", async () => {
    const { accessToken } = await registered();
    const wrong = {
      currentPassword: "not-the-password",
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    };

    const statuses = (
      await Promise.all(
        Array.from({ length: 10 }, () => changePassword(accessToken, wrong)),
      )
    ).map((res) => res.status);

    expect(statuses.filter((s) => s === 400)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
  });

  // ADR-0148: a session that has used its count up cannot keep the others from ending it.
  it("counts per session: another session still ends it, and changes the password", async () => {
    const { payload, accessToken } = await registered();
    const signedIn = await login(payload.email, payload.password);
    const other = signedIn.body.data.token as string;
    const cookie = sessionCookieOf(signedIn);
    const wrong = {
      currentPassword: "not-the-password",
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    };
    for (let i = 0; i < 5; i += 1) {
      expect((await changePassword(accessToken, wrong)).status).toBe(400);
    }
    expect((await changePassword(accessToken, wrong)).status).toBe(429);

    const listed = await api
      .get("/api/v1/auth/sessions")
      .set("Authorization", authHeader(other))
      .set("Cookie", cookie);
    const [, first] = listed.body.data.sessions as { id: string }[];
    const endOne = await api
      .post(`/api/v1/auth/sessions/${first!.id}/end`)
      .set("Authorization", authHeader(other))
      .send({ currentPassword: payload.password });
    expect(endOne.status).toBe(200);
    const endOthers = await api
      .post("/api/v1/auth/sessions/end-others")
      .set("Authorization", authHeader(other))
      .set("Cookie", cookie)
      .send({ currentPassword: payload.password });
    expect(endOthers.status).toBe(200);
    const change = await changePassword(other, {
      ...wrong,
      currentPassword: payload.password,
    });
    expect(change.status).toBe(200);

    // The first session's count is its own still: the right password is refused there.
    const stillBlocked = await changePassword(accessToken, {
      ...wrong,
      currentPassword: NEW_PASSWORD,
    });
    expect(stillBlocked.status).toBe(429);
  });

  it("a right password in one session leaves another's count as it was", async () => {
    const { payload, accessToken } = await registered();
    const other = (await login(payload.email, payload.password)).body.data
      .token as string;
    const change = (token: string, currentPassword: string) =>
      changeEmail(token, { currentPassword, email: newAddress() });
    for (let i = 0; i < 4; i += 1) {
      expect((await change(accessToken, "not-it")).status).toBe(400);
    }

    expect((await change(other, payload.password)).status).toBe(202);

    expect((await change(accessToken, "not-it")).status).toBe(400);
    expect((await change(accessToken, "not-it")).status).toBe(429);
  });

  it("counts per user: one user's misses do not block another", async () => {
    const first = await registered();
    const second = await registered();
    const wrong = {
      currentPassword: "not-the-password",
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    };
    for (let i = 0; i < 5; i += 1) {
      await changePassword(first.accessToken, wrong);
    }

    const res = await changePassword(second.accessToken, {
      ...wrong,
      currentPassword: second.payload.password,
    });

    expect(res.status).toBe(200);
  });
});

describe("A password change spends reset links sent before it (AC-5)", () => {
  it("a reset link from before the change no longer sets a password", async () => {
    const { payload, accessToken } = await registered();
    await api
      .post("/api/v1/auth/forgot-password")
      .send({ email: payload.email })
      .expect(200);
    await drainBackgroundTasks();
    const link = sender.messages.find((m) => /reset/i.test(m.subject))?.text;
    const token = decodeURIComponent(
      (link?.match(/[?&]token=([^&\s"]+)/) ?? [])[1] ?? "",
    );
    expect(token).not.toBe("");

    await changePassword(accessToken, {
      currentPassword: payload.password,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    }).expect(200);

    const reset = await api.post("/api/v1/auth/reset-password").send({
      token,
      password: "ThirdPassword123!",
      passwordConfirmation: "ThirdPassword123!",
    });
    expect(reset.status).toBe(400);
    expect((await login(payload.email, NEW_PASSWORD)).status).toBe(200);
  });
});

// --- Phase 2: the pending email change ---

const changeEmail = (accessToken: string, body: Record<string, unknown>) =>
  api
    .post("/api/v1/auth/change-email")
    .set("Authorization", authHeader(accessToken))
    .send(body);

const confirmEmailChange = (token: string) =>
  api.post("/api/v1/auth/confirm-email-change").send({ token });

const tokenIn = (text: string | undefined) =>
  decodeURIComponent((text?.match(/[?&]token=([^&\s"]+)/) ?? [])[1] ?? "");

/** The raw token of the newest confirmation sent to `address`. */
const confirmationTokenFor = (address: string) => {
  const sent = sender.messages.filter(
    (m) => m.to === address && /Confirm your new/.test(m.subject),
  );
  return tokenIn(sent[sent.length - 1]?.text);
};

const newAddress = () => `changed-${Date.now()}-${Math.random()}@example.com`;

const userRow = (id: string) => models.User.findByPk(id);

const registeredWithId = async () => {
  const account = await registered();
  const row = await models.User.findOne({
    where: { email: account.payload.email },
  });
  return { ...account, userId: row!.id };
};

describe("POST /auth/change-email (AC-6, AC-7)", () => {
  it("with the current password: 202, the account keeps its address, and both emails go out", async () => {
    const { payload, accessToken, userId } = await registeredWithId();
    const target = newAddress();

    const res = await changeEmail(accessToken, {
      currentPassword: payload.password,
      email: target,
    });
    await drainBackgroundTasks();

    expect(res.status).toBe(202);
    expect((await userRow(userId))!.email).toBe(payload.email);

    // AC-7: a link to the new address, a masked notice to the old one.
    expect(confirmationTokenFor(target)).not.toBe("");
    const notice = sender.messages.find(
      (m) => m.to === payload.email && /being changed/.test(m.subject),
    );
    expect(notice?.text).toContain(`${target.charAt(0)}•••@example.com`);
    expect(notice?.text).not.toContain(target);
  });

  it("a wrong current password answers 400 on the field and stores nothing", async () => {
    const { accessToken } = await registered();

    const res = await changeEmail(accessToken, {
      currentPassword: "not-the-password",
      email: newAddress(),
    });

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      { field: "currentPassword", message: "Current password is incorrect" },
    ]);
    expect(await models.EmailChangeToken.count()).toBe(0);
  });

  it("the account's own address answers 400 on email", async () => {
    const { payload, accessToken } = await registered();

    const res = await changeEmail(accessToken, {
      currentPassword: payload.password,
      email: payload.email.toUpperCase(),
    });

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: "email" }),
    ]);
  });

  it("an address another account holds answers 409", async () => {
    const { payload, accessToken } = await registered();
    const other = await registered();

    const res = await changeEmail(accessToken, {
      currentPassword: payload.password,
      email: other.payload.email,
    });

    expect(res.status).toBe(409);
    expect(await models.EmailChangeToken.count()).toBe(0);
  });

  it("shares the wrong-password count with change-password (AC-4, AC-6)", async () => {
    const { payload, accessToken } = await registered();
    for (let i = 0; i < 5; i += 1) {
      await changeEmail(accessToken, {
        currentPassword: "not-the-password",
        email: newAddress(),
      }).expect(400);
    }

    const blocked = await changePassword(accessToken, {
      currentPassword: payload.password,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });

    expect(blocked.status).toBe(429);
  });
});

describe("POST /auth/confirm-email-change (AC-8, AC-9)", () => {
  const requested = async () => {
    const account = await registeredWithId();
    const target = newAddress();
    await changeEmail(account.accessToken, {
      currentPassword: account.payload.password,
      email: target,
    }).expect(202);
    await drainBackgroundTasks();
    return { ...account, target, token: confirmationTokenFor(target) };
  };

  it("changes the email, marks it verified, and the new address logs in; no session needed", async () => {
    const { payload, userId, target, token } = await requested();

    const res = await confirmEmailChange(token);

    expect(res.status).toBe(200);
    const row = await userRow(userId);
    expect(row!.email).toBe(target);
    expect(row!.emailVerifiedAt).not.toBeNull();
    expect((await login(target, payload.password)).status).toBe(200);
    expect((await login(payload.email, payload.password)).status).toBe(401);
  });

  it("revokes the verification and reset links sent before it", async () => {
    const { payload, target, token, userId } = await requested();
    await api
      .post("/api/v1/auth/forgot-password")
      .send({ email: payload.email })
      .expect(200);
    await drainBackgroundTasks();
    const resetToken = tokenIn(
      sender.messages.find((m) => /reset/i.test(m.subject))?.text,
    );

    await confirmEmailChange(token).expect(200);

    const reset = await api.post("/api/v1/auth/reset-password").send({
      token: resetToken,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });
    expect(reset.status).toBe(400);
    expect(
      await models.EmailVerificationToken.count({
        where: { userId, usedAt: null },
      }),
    ).toBe(0);
    expect((await login(target, payload.password)).status).toBe(200);
  });

  it("a spent token answers the generic 400", async () => {
    const { token } = await requested();
    await confirmEmailChange(token).expect(200);

    const again = await confirmEmailChange(token);

    expect(again.status).toBe(400);
    expect(again.body.message).toBe(
      "Email change link is invalid or has expired.",
    );
  });

  it("an expired token answers the same 400 and changes nothing", async () => {
    const { payload, userId, token } = await requested();
    await models.EmailChangeToken.update(
      { expiresAt: new Date(Date.now() - 1000) },
      { where: { userId } },
    );

    expect((await confirmEmailChange(token)).status).toBe(400);
    expect((await userRow(userId))!.email).toBe(payload.email);
  });

  it("an unknown token answers the same 400", async () => {
    expect((await confirmEmailChange("not-a-real-token")).status).toBe(400);
  });

  it("two confirmations racing each other change the email once", async () => {
    const { token, userId, target } = await requested();

    const statuses = (
      await Promise.all([confirmEmailChange(token), confirmEmailChange(token)])
    ).map((res) => res.status);

    expect(statuses.sort()).toEqual([200, 400]);
    expect((await userRow(userId))!.email).toBe(target);
  });

  it("an address taken since the request answers 409, and nothing changes", async () => {
    const { payload, userId, target, token } = await requested();
    await api
      .post("/api/v1/auth/register")
      .send({ ...buildUserPayload(), email: target })
      .expect(201);

    const res = await confirmEmailChange(token);

    expect(res.status).toBe(409);
    expect((await userRow(userId))!.email).toBe(payload.email);
  });

  it("a new request replaces a pending one, and the earlier link stops working (AC-9)", async () => {
    const { payload, accessToken, userId, token: first } = await requested();
    const second = newAddress();
    await changeEmail(accessToken, {
      currentPassword: payload.password,
      email: second,
    }).expect(202);
    await drainBackgroundTasks();

    expect((await confirmEmailChange(first)).status).toBe(400);
    expect(
      (await confirmEmailChange(confirmationTokenFor(second))).status,
    ).toBe(200);
    expect((await userRow(userId))!.email).toBe(second);
  });

  it("two requests at once leave one working link: the other answers 409 (D-11)", async () => {
    const { payload, accessToken, userId } = await registeredWithId();

    const statuses = (
      await Promise.all([
        changeEmail(accessToken, {
          currentPassword: payload.password,
          email: newAddress(),
        }),
        changeEmail(accessToken, {
          currentPassword: payload.password,
          email: newAddress(),
        }),
      ])
    ).map((res) => res.status);

    // Either both serialised (the second superseded the first) or one lost
    // the race on the index; never two pending rows.
    expect(statuses.every((s) => s === 202 || s === 409)).toBe(true);
    expect(
      await models.EmailChangeToken.count({ where: { userId, usedAt: null } }),
    ).toBe(1);
  });

  it("a password change cancels a pending email change (D-09)", async () => {
    const { payload, accessToken, userId, token } = await requested();
    await changePassword(accessToken, {
      currentPassword: payload.password,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    }).expect(200);

    expect((await confirmEmailChange(token)).status).toBe(400);
    expect((await userRow(userId))!.email).toBe(payload.email);
  });

  it("a password reset cancels a pending email change (D-09)", async () => {
    const { payload, userId, token } = await requested();
    await api
      .post("/api/v1/auth/forgot-password")
      .send({ email: payload.email })
      .expect(200);
    await drainBackgroundTasks();
    const resetToken = tokenIn(
      sender.messages.find((m) => /reset/i.test(m.subject))?.text,
    );
    await api
      .post("/api/v1/auth/reset-password")
      .send({
        token: resetToken,
        password: NEW_PASSWORD,
        passwordConfirmation: NEW_PASSWORD,
      })
      .expect(200);

    expect((await confirmEmailChange(token)).status).toBe(400);
    expect((await userRow(userId))!.email).toBe(payload.email);
  });
});

describe("A password change or reset tells the account's address (AC-10)", () => {
  const passwordNotices = (address: string) =>
    sender.messages.filter(
      (m) => m.to === address && /password was changed/.test(m.subject),
    );

  it("after a change", async () => {
    const { payload, accessToken } = await registered();

    await changePassword(accessToken, {
      currentPassword: payload.password,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    }).expect(200);
    await drainBackgroundTasks();

    expect(passwordNotices(payload.email)).toHaveLength(1);
  });

  it("after a reset", async () => {
    const { payload } = await registered();
    await api
      .post("/api/v1/auth/forgot-password")
      .send({ email: payload.email })
      .expect(200);
    await drainBackgroundTasks();
    const resetToken = tokenIn(
      sender.messages.find((m) => /reset/i.test(m.subject))?.text,
    );

    await api
      .post("/api/v1/auth/reset-password")
      .send({
        token: resetToken,
        password: NEW_PASSWORD,
        passwordConfirmation: NEW_PASSWORD,
      })
      .expect(200);
    await drainBackgroundTasks();

    expect(passwordNotices(payload.email)).toHaveLength(1);
  });

  it("not after a wrong current password", async () => {
    const { payload, accessToken } = await registered();

    await changePassword(accessToken, {
      currentPassword: "not-the-password",
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    }).expect(400);
    await drainBackgroundTasks();

    expect(passwordNotices(payload.email)).toHaveLength(0);
  });
});
