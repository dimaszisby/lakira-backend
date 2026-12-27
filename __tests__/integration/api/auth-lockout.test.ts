import { env } from "@/config/envManager.js";
import { redisClient } from "@/utils/redis-client.js";
import { redisReady } from "../helpers/redis-ready.js";
import { createHash } from "crypto";
import { api, buildUserPayload } from "../helpers/test-utils.js";
import { appWith } from "../helpers/app-with.js";
import { buildAuthFeature } from "@/features/auth/feature.js";
import type { EmailMessage } from "@/features/auth/application/ports/EmailSender.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";

const describeRedis = env.ENABLE_REDIS_INTEGRATION ? describe : describe.skip;

describeRedis("POST /api/v1/auth/login — account lockout", () => {
  // Counted in Redis, not in the memory a not-ready client falls back to.
  beforeAll(redisReady);

  const lockoutKey = (email: string) =>
    `auth:lockout:${createHash("sha256")
      .update(email.trim().toLowerCase())
      .digest("hex")}`;

  it("returns 429 with Retry-After after 5 failed attempts", async () => {
    const payload = buildUserPayload();
    const registerRes = await api
      .post("/api/v1/auth/register")
      .send(payload)
      .expect(201);
    expect(registerRes.body.status).toBe("success");

    await redisClient.del(lockoutKey(payload.email));

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await api.post("/api/v1/auth/login").send({
        email: payload.email,
        password: "WrongPassword!",
      });
      expect(res.status).toBe(401);
    }

    const lockoutRes = await api.post("/api/v1/auth/login").send({
      email: payload.email,
      password: "WrongPassword!",
    });

    expect(lockoutRes.status).toBe(429);
    expect(lockoutRes.headers["retry-after"]).toBe("900");

    await redisClient.del(lockoutKey(payload.email));
  });

  // #386 (Q1 of the dated run of 2026-12-04): wrong guesses sent together all read
  // the same count when it was checked first and recorded after bcrypt, and 30 of
  // them answered 30 x 401. Each is now counted before it is judged.
  it("judges at most 5 of 30 parallel wrong guesses", async () => {
    const payload = buildUserPayload();
    await api.post("/api/v1/auth/register").send(payload).expect(201);
    await redisClient.del(lockoutKey(payload.email));

    const statuses = (
      await Promise.all(
        Array.from({ length: 30 }, () =>
          api.post("/api/v1/auth/login").send({
            email: payload.email,
            password: "WrongPassword!",
          }),
        ),
      )
    ).map((res) => res.status);

    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(25);

    // One window, started by the first attempt and not extended by the refusals.
    const ttl = await redisClient.ttl(lockoutKey(payload.email));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(900);

    // Locked: the right password is refused too until the window passes.
    const right = await api.post("/api/v1/auth/login").send({
      email: payload.email,
      password: payload.password,
    });
    expect(right.status).toBe(429);

    await redisClient.del(lockoutKey(payload.email));
  });

  // The lockout says nothing about whether an account exists.
  it("answers an unregistered address as it answers a real one", async () => {
    const email = `nobody-${Date.now()}@example.com`;
    await redisClient.del(lockoutKey(email));

    const statuses: number[] = [];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const res = await api
        .post("/api/v1/auth/login")
        .send({ email, password: "WrongPassword!" });
      statuses.push(res.status);
    }

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    await redisClient.del(lockoutKey(email));
  });

  it("resets the counter after a successful login", async () => {
    const payload = buildUserPayload();
    await api.post("/api/v1/auth/register").send(payload).expect(201);
    await redisClient.del(lockoutKey(payload.email));

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const res = await api.post("/api/v1/auth/login").send({
        email: payload.email,
        password: "WrongPassword!",
      });
      expect(res.status).toBe(401);
    }

    const okRes = await api.post("/api/v1/auth/login").send({
      email: payload.email,
      password: payload.password,
    });
    expect(okRes.status).toBe(200);

    const counter = await redisClient.get(lockoutKey(payload.email));
    expect(counter).toBeNull();

    await redisClient.del(lockoutKey(payload.email));
  });

  // ADR-0148: a reset is the way back in for whoever holds the inbox.
  it("a completed reset ends the lockout, and a refused one does not", async () => {
    const sent: EmailMessage[] = [];
    const app = appWith({
      auth: buildAuthFeature({
        emailSender: { send: async (message) => void sent.push(message) },
      }),
    });
    const payload = buildUserPayload();
    await app.post("/api/v1/auth/register").send(payload).expect(201);
    await redisClient.del(lockoutKey(payload.email));
    const signIn = (password: string) =>
      app.post("/api/v1/auth/login").send({ email: payload.email, password });
    const reset = (token: string) =>
      app.post("/api/v1/auth/reset-password").send({
        token,
        password: "BrandNewPass123!",
        passwordConfirmation: "BrandNewPass123!",
      });
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await signIn("WrongPassword!")).status).toBe(401);
    }
    expect((await signIn(payload.password)).status).toBe(429);

    expect((await reset("not-a-token-that-was-ever-sent")).status).toBe(400);
    expect((await signIn(payload.password)).status).toBe(429);

    await app
      .post("/api/v1/auth/forgot-password")
      .send({ email: payload.email })
      .expect(200);
    await drainBackgroundTasks();
    const email = sent.find((message) => /reset/i.test(message.subject));
    const token = /[?&]token=([^&\s"]+)/.exec(email?.text ?? "")?.[1] ?? "";
    expect((await reset(decodeURIComponent(token))).status).toBe(200);

    expect((await signIn("BrandNewPass123!")).status).toBe(200);
    await redisClient.del(lockoutKey(payload.email));
  });
});
