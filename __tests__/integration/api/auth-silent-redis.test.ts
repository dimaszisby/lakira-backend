/**
 * #447 H63 (the dated run of 2026-12-22). A login and a password change each send Redis four
 * commands in a row: the global limiter, the route's own, the attempt counter's reservation and its
 * reset. With Redis connected and silent, each waited out its own 500 ms, over 2 s in all.
 *
 * Under NODE_ENV=test the app's limiters count in memory, so two that count in Redis stand in
 * front of the real app; the counters are the app's own.
 */
import express from "express";
import rateLimit from "express-rate-limit";
import app from "@/server.js";
import { env } from "@/config/envManager.js";
import { RedisOrMemoryStore } from "@/shared/middleware/rate-limiter.js";
import { redisClient } from "@/utils/redis-client.js";
import { withinDeadline } from "@/utils/redis-deadline.js";
import request from "../../helpers/request.js";
import { redisReady } from "../helpers/redis-ready.js";
import { authHeader, createTestUser } from "../helpers/test-utils.js";

const describeRedis = env.ENABLE_REDIS_INTEGRATION ? describe : describe.skip;

/** Four waits of 500 ms are 2 s; one, and three short ones, are 650 ms, and bcrypt adds to it. */
const PROMPT_MS = 1_500;

const NEW_PASSWORD = "Another1!pass";

const limiter = (name: string) =>
  rateLimit({
    store: new RedisOrMemoryStore(name),
    windowMs: 60_000,
    limit: 1_000,
    keyGenerator: () => "one-client",
  });

const limitedApp = express();
limitedApp.use(limiter("h63-global"), limiter("h63-route"), app);

const hangRedis = () =>
  (["eval", "set", "incr", "expire", "ttl", "del"] as const).map((command) =>
    jest
      .spyOn(redisClient, command)
      .mockImplementation((() => new Promise<never>(() => {})) as never),
  );

describeRedis("checking a password while Redis is silent (#447 H63)", () => {
  beforeAll(redisReady);

  beforeEach(async () => {
    await redisClient.flushDb();
    // Answering, whatever an earlier test left behind.
    await withinDeadline(redisClient.ping());
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await redisClient.flushDb();
  });

  it("signs in, and changes the password, each on one full wait", async () => {
    const { token, payload } = await createTestUser();
    const [limit, reserve] = hangRedis();

    const signingIn = Date.now();
    const signedIn = await request(limitedApp)
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });
    const signInMs = Date.now() - signingIn;

    expect(signedIn.status).toBe(200);
    expect(signInMs).toBeLessThan(PROMPT_MS);
    // Both limiters and the counter asked Redis: not a pass by their being off.
    expect(limit).toHaveBeenCalledTimes(2);
    expect(reserve).toHaveBeenCalledTimes(1);

    const changing = Date.now();
    const changed = await request(limitedApp)
      .post("/api/v1/auth/change-password")
      .set("Authorization", authHeader(token))
      .send({
        currentPassword: payload.password,
        password: NEW_PASSWORD,
        passwordConfirmation: NEW_PASSWORD,
      });

    expect(changed.status).toBe(200);
    expect(Date.now() - changing).toBeLessThan(PROMPT_MS);
  });

  it("still refuses past the lockout's limit", async () => {
    const { payload } = await createTestUser();
    // Off in .env.test, which lets an attempt Redis cannot count through uncounted.
    jest.replaceProperty(env, "DISABLE_RATE_LIMITING", false);
    hangRedis();

    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await request(limitedApp)
        .post("/api/v1/auth/login")
        .send({ email: payload.email, password: "WrongPassword1!" });
      statuses.push(res.status);
    }

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });
});
