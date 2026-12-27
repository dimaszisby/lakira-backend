import { describe, it, expect, jest } from "@jest/globals";
import express, { type RequestHandler } from "express";
import request from "../../../helpers/request.js";
import { hashEmail } from "@/utils/email-hash.js";

// The real express-rate-limit, as in register-rate-limiter.trip.test.ts: this
// proves what a throttled client actually receives from every limiter (C3
// residual 3, kit error-envelope-residuals AC-5). Each limit is mocked to 1 so
// the second request trips it. NODE_ENV=test selects the in-memory store.
jest.mock("@/config/envManager.js", () => ({
  env: {
    NODE_ENV: "test",
    REDIS_REQUIRED: false,
    DISABLE_RATE_LIMITING: false,
    RATE_LIMIT_GLOBAL_MAX: 1,
    RATE_LIMIT_USER_MAX: 1,
    RATE_LIMIT_ANALYTICS_MAX: 1,
    RATE_LIMIT_SWITCH_ORG_MAX: 1,
    RATE_LIMIT_PASSWORD_RESET_EMAIL_MAX: 1,
    RATE_LIMIT_PASSWORD_RESET_IP_MAX: 1,
    RATE_LIMIT_EMAIL_VERIFICATION_EMAIL_MAX: 1,
    RATE_LIMIT_EMAIL_VERIFICATION_IP_MAX: 1,
    RATE_LIMIT_REGISTER_IP_MAX: 1,
    RATE_LIMIT_LOGIN_MAX: 1,
    RATE_LIMIT_AUTH_SESSION_MAX: 1,
    RATE_LIMIT_EMAIL_CHANGE_USER_MAX: 1,
    RATE_LIMIT_INVITE_USER_MAX: 1,
  },
}));

jest.mock("@/utils/logger.js", () => ({
  warn: jest.fn(),
  info: jest.fn(),
}));

jest.mock("@/utils/redis-client.js", () => ({
  redisClient: { isReady: false, eval: jest.fn() },
}));

const loggerMock = jest.requireMock("@/utils/logger.js") as {
  warn: jest.Mock;
};

type LimiterModule = typeof import("@/shared/middleware/rate-limiter.js");
type FactoryName = Extract<keyof LimiterModule, `create${string}RateLimiter`>;

const BODY_EMAIL = "someone@example.com";
// Mixed case on purpose: the limiter lower-cases the address before use.
const USER = { id: "user-1", email: "Member@Example.com" };

// Factory, the message a client gets, the warn line's fixed message, and what
// its metadata names. Requests here carry no user, so each line names the
// client as the limiter keys it, or the hash of the email from the body
// (#317 Y3, kit D-02).
type Subject = "client" | "emailHash";
const LIMITERS: [FactoryName, string, string, Subject][] = [
  [
    "createGlobalRateLimiter",
    "Too many requests, please try again later.",
    "[RATE LIMITER] Global limit hit",
    "client",
  ],
  [
    "createUserRateLimiter",
    "Too many requests, please try again later.",
    "[RATE LIMITER] User limit hit",
    "client",
  ],
  [
    "createCredentialRateLimiter",
    "Too many requests, please try again later.",
    "[RATE LIMITER] Credential limit hit",
    "client",
  ],
  [
    "createAnalyticsRateLimiter",
    "Too many visualization requests, slow down.",
    "[RATE LIMITER] Analytics limit hit",
    "client",
  ],
  [
    "createSwitchOrgRateLimiter",
    "Too many organization switch requests, please try again later.",
    "[RATE LIMITER] Switch-org limit hit",
    "client",
  ],
  [
    "createPasswordResetEmailRateLimiter",
    "Too many password reset requests. If this address has an account, the link in the newest email still works.",
    "[RATE LIMITER] Password reset email limit hit",
    "emailHash",
  ],
  [
    "createPasswordResetIpRateLimiter",
    "Too many password reset requests, please try again later.",
    "[RATE LIMITER] Password reset IP limit hit",
    "client",
  ],
  [
    "createEmailVerificationEmailRateLimiter",
    "Too many verification email requests, please try again later.",
    "[RATE LIMITER] Email verification email limit hit",
    "client",
  ],
  [
    "createEmailVerificationIpRateLimiter",
    "Too many verification email requests, please try again later.",
    "[RATE LIMITER] Email verification IP limit hit",
    "client",
  ],
  [
    "createRegisterIpRateLimiter",
    "Too many registration attempts, please try again later.",
    "[RATE LIMITER] Registration IP limit hit",
    "client",
  ],
  [
    "createLoginRateLimiter",
    "Too many login attempts, please try again later.",
    "[RATE LIMITER] Login limit hit",
    "client",
  ],
  [
    "createAuthSessionRateLimiter",
    "Too many requests, please try again later.",
    "[RATE LIMITER] Session limit hit",
    "client",
  ],
  [
    "createEmailChangeRateLimiter",
    "Too many email change requests, please try again later.",
    "[RATE LIMITER] Email change limit hit",
    "client",
  ],
  [
    "createInviteRateLimiter",
    "Too many invitations, please try again later.",
    "[RATE LIMITER] Invite limit hit",
    "client",
  ],
];

// The client, behind one trusted proxy: an IPv6 address, whose /64 is what the
// limiter counts and what a line may name. The raw address must not appear.
const CLIENT_IP = "2001:db8:0:0:1:2:3:4";
const CLIENT_KEY = "2001:db8:0:0::/64";
const USER_AGENT = "probe-agent/9.9";

const buildApp = (limiter: RequestHandler, user?: typeof USER) => {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use((req, _res, next) => {
    if (user) Object.assign(req, { user });
    next();
  });
  app.post("/limited", limiter, (_req, res) => {
    res.status(200).json({ status: "success" });
  });
  return app;
};

describe("rate limiters answer through the error envelope", () => {
  it("covers every limiter factory the module exports", async () => {
    const limiters = await import("@/shared/middleware/rate-limiter.js");
    const exported = Object.keys(limiters).filter((name) =>
      /^create.*RateLimiter$/.test(name),
    );

    expect(LIMITERS.map(([name]) => name).sort()).toEqual(exported.sort());
  });

  it.each(LIMITERS)("%s", async (factory, message, logMessage, subject) => {
    const limiters = await import("@/shared/middleware/rate-limiter.js");
    const app = buildApp(limiters[factory]() as RequestHandler);
    const send = () =>
      request(app)
        .post("/limited")
        .set("X-Forwarded-For", CLIENT_IP)
        .set("User-Agent", USER_AGENT)
        .send({ email: BODY_EMAIL });

    expect((await send()).status).toBe(200);
    loggerMock.warn.mockClear();
    const blocked = await send();

    expect(blocked.status).toBe(429);
    expect(blocked.type).toBe("application/json");
    expect(blocked.body).toStrictEqual({ status: "fail", message });
    expect(blocked.headers["ratelimit-limit"]).toBe("1");
    expect(blocked.headers["ratelimit-remaining"]).toBe("0");
    expect(blocked.headers["ratelimit-reset"]).toBeDefined();
    // The spec declares it on every 429 (release-and-retry-after D-02).
    expect(blocked.headers["retry-after"]).toMatch(/^\d+$/);
    expect(loggerMock.warn).toHaveBeenCalledTimes(1);
    expect(loggerMock.warn).toHaveBeenCalledWith(
      logMessage,
      subject === "client"
        ? { client: CLIENT_KEY }
        : { emailHash: hashEmail(BODY_EMAIL) },
    );
  });

  // #317 Y3 (kit D-02): a line names the client by the limiter's key, in a
  // field. Message text is never redacted, and the raw address and the user
  // agent were in it.
  it.each(LIMITERS)(
    "%s logs neither the raw address nor the user agent",
    async (factory) => {
      const limiters = await import("@/shared/middleware/rate-limiter.js");
      const app = buildApp(limiters[factory]() as RequestHandler);
      const send = () =>
        request(app)
          .post("/limited")
          .set("X-Forwarded-For", CLIENT_IP)
          .set("User-Agent", USER_AGENT)
          .send({});

      await send();
      loggerMock.warn.mockClear();
      expect((await send()).status).toBe(429);

      const logged = JSON.stringify(loggerMock.warn.mock.calls);
      expect(logged).not.toContain(CLIENT_IP);
      expect(logged).not.toContain("2001:db8::1:2:3:4");
      expect(logged).not.toContain(USER_AGENT);
      expect(loggerMock.warn.mock.calls[0][0]).not.toContain("2001");
    },
  );

  // Audit S8, kit log-redaction-coverage D-05. Redaction is by metadata key, so
  // an address inside a message is never masked. Each limiter is tripped with
  // an email in the body and one on the user, and may log neither.
  it.each(LIMITERS)("%s logs no email address", async (factory) => {
    const limiters = await import("@/shared/middleware/rate-limiter.js");
    const app = buildApp(limiters[factory]() as RequestHandler, USER);
    const send = () =>
      request(app).post("/limited").send({ email: BODY_EMAIL });

    await send();
    loggerMock.warn.mockClear();
    expect((await send()).status).toBe(429);

    const logged = JSON.stringify(loggerMock.warn.mock.calls).toLowerCase();
    expect(logged).not.toContain(BODY_EMAIL);
    expect(logged).not.toContain(USER.email.toLowerCase());
    expect(logged).not.toContain("undefined");
  });

  it("names the email hash in full when the password reset limiter trips", async () => {
    const limiters = await import("@/shared/middleware/rate-limiter.js");
    const app = buildApp(
      limiters.createPasswordResetEmailRateLimiter() as RequestHandler,
    );
    const send = () =>
      request(app).post("/limited").send({ email: " Someone@Example.com " });

    await send();
    loggerMock.warn.mockClear();
    expect((await send()).status).toBe(429);

    expect(loggerMock.warn).toHaveBeenCalledWith(
      "[RATE LIMITER] Password reset email limit hit",
      { emailHash: hashEmail(BODY_EMAIL) },
    );
  });

  // The fallback branches: no usable email in the body, and a user with no id.
  const FALLBACKS: [FactoryName, object, Partial<typeof USER> | undefined][] = [
    ["createPasswordResetEmailRateLimiter", { email: "   " }, undefined],
    ["createPasswordResetEmailRateLimiter", { email: 42 }, undefined],
    ["createEmailVerificationEmailRateLimiter", {}, { email: USER.email }],
  ];

  it.each(FALLBACKS)(
    "%s falls back to the IP for %j",
    async (factory, body, user) => {
      const limiters = await import("@/shared/middleware/rate-limiter.js");
      const app = buildApp(
        limiters[factory]() as RequestHandler,
        user as typeof USER | undefined,
      );
      const send = () => request(app).post("/limited").send(body);

      await send();
      loggerMock.warn.mockClear();
      expect((await send()).status).toBe(429);

      const [line, meta] = loggerMock.warn.mock.calls[0] as [string, object];
      expect(line).toMatch(/^\[RATE LIMITER\] [A-Za-z -]+ limit hit$/);
      expect(meta).toEqual({ client: expect.stringMatching(/^[0-9a-f:./]+$/) });
      expect(JSON.stringify(meta).toLowerCase()).not.toContain(
        USER.email.toLowerCase(),
      );
    },
  );

  it("names the user, not the email, when the verification limiter trips", async () => {
    const limiters = await import("@/shared/middleware/rate-limiter.js");
    const app = buildApp(
      limiters.createEmailVerificationEmailRateLimiter() as RequestHandler,
      USER,
    );
    const send = () => request(app).post("/limited").send({});

    await send();
    loggerMock.warn.mockClear();
    expect((await send()).status).toBe(429);

    expect(loggerMock.warn).toHaveBeenCalledWith(
      "[RATE LIMITER] Email verification email limit hit",
      { userId: USER.id },
    );
  });
});

// Kit api-tooling-residuals, D-08 (audit X26). Refresh, logout and login shared one
// per-IP bucket under userRateLimiter, so a client's refreshes could lock out its
// logins. Each limit is 1 here.
describe("login's budget", () => {
  it("is not spent by refresh or logout", async () => {
    const { createLoginRateLimiter, createAuthSessionRateLimiter } =
      await import("@/shared/middleware/rate-limiter.js");
    const session = createAuthSessionRateLimiter();
    const app = express();
    const ok: RequestHandler = (_req, res) => {
      res.status(200).json({ ok: true });
    };
    app.post("/login", createLoginRateLimiter(), ok);
    app.post("/refresh", session, ok);
    app.post("/logout", session, ok);

    expect((await request(app).post("/refresh")).status).toBe(200);
    expect((await request(app).post("/logout")).status).toBe(429);
    expect((await request(app).post("/login")).status).toBe(200);
  });
});
