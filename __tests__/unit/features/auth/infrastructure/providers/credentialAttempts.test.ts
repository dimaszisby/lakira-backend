import { jest } from "@jest/globals";
import { credentialAttemptCounter } from "@/features/auth/infrastructure/providers/credentialAttempts.js";
import {
  makeAttemptCounter,
  type LockoutRedisClient,
} from "@/features/auth/infrastructure/providers/attemptCounter.js";
import {
  LOCKOUT_THRESHOLD,
  LOCKOUT_TTL_SECONDS,
} from "@/features/auth/infrastructure/providers/loginLockout.js";
import logger from "@/utils/logger.js";

type MockRedis = jest.Mocked<LockoutRedisClient> & { isReady: boolean };

const buildRedis = (overrides: Partial<MockRedis> = {}): MockRedis =>
  ({
    isReady: true,
    set: jest.fn<LockoutRedisClient["set"]>(),
    incr: jest.fn<LockoutRedisClient["incr"]>(),
    expire: jest.fn<LockoutRedisClient["expire"]>(),
    ttl: jest.fn<LockoutRedisClient["ttl"]>(),
    del: jest.fn<LockoutRedisClient["del"]>(),
    ...overrides,
  }) as MockRedis;

const USER_ID = "8f9c2f4e-6a1b-4c3d-9e8f-0a1b2c3d4e5f";
const SESSION_ID = "1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5";
const SUBJECT = { userId: USER_ID, sessionId: SESSION_ID };
const KEY = `auth:credential-attempts:${USER_ID}:${SESSION_ID}`;

describe("credentialAttemptCounter (credential-changes D-04)", () => {
  afterEach(() => jest.restoreAllMocks());

  /** A Redis whose INCR counts from 1, as the real one does. */
  const counting = (redis: MockRedis) => {
    let n = 0;
    redis.incr.mockImplementation(async () => {
      n += 1;
      return n;
    });
    return redis;
  };

  it("keys by user and session under its own prefix, apart from the login lockout", async () => {
    const redis = counting(buildRedis());

    await credentialAttemptCounter.reserve(SUBJECT, redis);

    expect(redis.incr).toHaveBeenCalledWith(KEY);
  });

  // ADR-0148: a token signed before it names no session; the user has one count for those.
  it("keys by user alone when the token names no session", async () => {
    const redis = counting(buildRedis());

    await credentialAttemptCounter.reserve(
      { userId: USER_ID, sessionId: null },
      redis,
    );

    expect(redis.incr).toHaveBeenCalledWith(
      `auth:credential-attempts:${USER_ID}`,
    );
  });

  it("counts two sessions of a user apart", async () => {
    const counts = new Map<string, number>();
    const redis = buildRedis();
    redis.incr.mockImplementation(async (key) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key)!;
    });
    for (let i = 0; i < LOCKOUT_THRESHOLD; i += 1) {
      await credentialAttemptCounter.reserve(SUBJECT, redis);
    }

    await expect(
      credentialAttemptCounter.reserve(SUBJECT, redis),
    ).rejects.toMatchObject({ kind: "too_many_attempts" });
    await expect(
      credentialAttemptCounter.reserve(
        { userId: USER_ID, sessionId: "another-session" },
        redis,
      ),
    ).resolves.toBeUndefined();
  });

  it("refuses with 429 and its own message past the login lockout's threshold", async () => {
    const redis = buildRedis();
    redis.incr.mockResolvedValue(LOCKOUT_THRESHOLD + 1);

    await expect(
      credentialAttemptCounter.reserve(SUBJECT, redis),
    ).rejects.toMatchObject({
      kind: "too_many_attempts",
      message: "Too many incorrect passwords. Please try again later.",
    });
  });

  it("starts the window on the first attempt", async () => {
    const redis = counting(buildRedis());

    await credentialAttemptCounter.reserve(SUBJECT, redis);
    await credentialAttemptCounter.reserve(SUBJECT, redis);

    // #317 Y5: the window and its expiry exist before the count.
    expect(redis.set).toHaveBeenCalledWith(KEY, "0", {
      EX: LOCKOUT_TTL_SECONDS,
      NX: true,
    });
    expect(redis.expire).toHaveBeenCalledTimes(1);
    expect(redis.expire).toHaveBeenCalledWith(KEY, LOCKOUT_TTL_SECONDS);
  });

  it("counts in memory, logged under its own name, when Redis is down", async () => {
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
    const redis = buildRedis();
    redis.incr.mockRejectedValue(new Error("ECONNREFUSED"));

    await expect(
      credentialAttemptCounter.reserve(SUBJECT, redis),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      "auth.credentials.redis_unavailable",
      expect.objectContaining({ op: "reserve" }),
    );
  });

  it("counts in memory, touching nothing, while the client is not ready (ADR-0121)", async () => {
    const redis = buildRedis({ isReady: false });

    await credentialAttemptCounter.reserve(SUBJECT, redis);
    await credentialAttemptCounter.reset(SUBJECT, redis);

    expect(redis.incr).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it("reserve counts each attempt before it is judged, and refuses past the limit (review MEDIUM-1)", async () => {
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
    const redis = buildRedis();
    let n = 0;
    redis.incr.mockImplementation(async () => {
      n += 1;
      return n;
    });

    for (let i = 0; i < LOCKOUT_THRESHOLD; i += 1) {
      await expect(
        credentialAttemptCounter.reserve(SUBJECT, redis),
      ).resolves.toBeUndefined();
    }
    await expect(
      credentialAttemptCounter.reserve(SUBJECT, redis),
    ).rejects.toMatchObject({ kind: "too_many_attempts" });
    expect(redis.expire).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("auth.credentials.attempts_exceeded", {
      userId: USER_ID,
    });
  });

  it("reset deletes the session's count", async () => {
    const redis = buildRedis();

    await credentialAttemptCounter.reset(SUBJECT, redis);

    expect(redis.del).toHaveBeenCalledWith(KEY);
  });
});

describe("makeAttemptCounter", () => {
  it("uses the threshold, window and names it is given", async () => {
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
    const counter = makeAttemptCounter({
      keyOf: (s) => `test:${s}`,
      threshold: 2,
      ttlSeconds: 60,
      message: "slow down",
      events: { triggered: "test.triggered", unavailable: "test.unavailable" },
      meta: (s) => ({ subject: s }),
    });
    const redis = buildRedis();
    redis.incr
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(4);

    await counter.reserve("a", redis);
    await counter.reserve("a", redis);
    expect(redis.expire).toHaveBeenCalledTimes(1);
    expect(redis.expire).toHaveBeenCalledWith("test:a", 60);
    expect(warn).not.toHaveBeenCalled();

    await expect(counter.reserve("a", redis)).rejects.toMatchObject({
      kind: "too_many_attempts",
      message: "slow down",
    });
    expect(warn).toHaveBeenCalledWith("test.triggered", { subject: "a" });

    // The trigger is logged once per window, not on every refusal after it.
    await expect(counter.reserve("a", redis)).rejects.toMatchObject({
      kind: "too_many_attempts",
    });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
