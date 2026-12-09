import { jest } from "@jest/globals";
import {
  reserveLoginAttempt,
  resetLockout,
  LOCKOUT_THRESHOLD,
  LOCKOUT_TTL_SECONDS,
  type LockoutRedisClient,
} from "@/features/auth/infrastructure/http/loginLockout.js";
import AppError from "@/utils/AppError.js";
import logger from "@/utils/logger.js";

type MockRedis = jest.Mocked<LockoutRedisClient> & { isOpen: boolean };

const buildRedis = (overrides: Partial<MockRedis> = {}): MockRedis => {
  const client = {
    isOpen: true,
    incr: jest.fn<LockoutRedisClient["incr"]>(),
    expire: jest.fn<LockoutRedisClient["expire"]>(),
    ttl: jest.fn<LockoutRedisClient["ttl"]>(),
    del: jest.fn<LockoutRedisClient["del"]>(),
    ...overrides,
  } as MockRedis;
  return client;
};

describe("loginLockout", () => {
  const email = "victim@example.com";

  // #386: each attempt is counted before it is judged, so parallel guesses cannot
  // all read the same count.
  describe("reserveLoginAttempt", () => {
    it("counts the attempt under the hashed address and starts the window", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(1);
      await expect(reserveLoginAttempt(email, redis)).resolves.toBeUndefined();
      expect(redis.incr).toHaveBeenCalledWith(
        expect.stringMatching(/^auth:lockout:[a-f0-9]{64}$/),
      );
      expect(redis.expire).toHaveBeenCalledWith(
        expect.stringMatching(/^auth:lockout:/),
        LOCKOUT_TTL_SECONDS,
      );
    });

    it("lets the attempt at the threshold be judged", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(LOCKOUT_THRESHOLD);
      await expect(reserveLoginAttempt(email, redis)).resolves.toBeUndefined();
      expect(redis.expire).not.toHaveBeenCalled();
    });

    it("throws a 429 AppError past the threshold", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(LOCKOUT_THRESHOLD + 1);
      const err = await reserveLoginAttempt(email, redis).catch((e) => e);
      expect(err).toBeInstanceOf(AppError);
      expect(err).toMatchObject({ statusCode: 429 });
    });

    it("fails open when redis is closed", async () => {
      const redis = buildRedis({ isOpen: false });
      await expect(reserveLoginAttempt(email, redis)).resolves.toBeUndefined();
      expect(redis.incr).not.toHaveBeenCalled();
    });

    it("fails open, logged, when redis throws", async () => {
      const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
      const redis = buildRedis();
      redis.incr.mockRejectedValue(new Error("ECONNREFUSED"));
      await expect(reserveLoginAttempt(email, redis)).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        "auth.lockout.redis_unavailable",
        expect.objectContaining({ op: "reserve" }),
      );
      warn.mockRestore();
    });

    it("logs the trigger once, by the address's hash, never the address", async () => {
      const warn = jest.spyOn(logger, "warn").mockImplementation(() => logger);
      const redis = buildRedis();
      redis.ttl.mockResolvedValue(900);
      redis.incr
        .mockResolvedValueOnce(LOCKOUT_THRESHOLD + 1)
        .mockResolvedValueOnce(LOCKOUT_THRESHOLD + 2);

      await reserveLoginAttempt(email, redis).catch(() => undefined);
      await reserveLoginAttempt(email, redis).catch(() => undefined);

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith("auth.lockout.triggered", {
        emailHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(email);
      warn.mockRestore();
    });

    // Review L-1: a window whose first EXPIRE was lost would never end.
    it("gives a refused key with no window one, so the lock still lifts", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(LOCKOUT_THRESHOLD + 1);
      redis.ttl.mockResolvedValue(-1);

      await expect(reserveLoginAttempt(email, redis)).rejects.toMatchObject({
        statusCode: 429,
      });
      expect(redis.expire).toHaveBeenCalledWith(
        expect.stringMatching(/^auth:lockout:/),
        LOCKOUT_TTL_SECONDS,
      );
    });

    it("leaves a refused key's running window alone", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(LOCKOUT_THRESHOLD + 1);
      redis.ttl.mockResolvedValue(600);

      await expect(reserveLoginAttempt(email, redis)).rejects.toMatchObject({
        statusCode: 429,
      });
      expect(redis.expire).not.toHaveBeenCalled();
    });

    it("still refuses a counted attempt when the window check fails", async () => {
      jest.spyOn(logger, "warn").mockImplementation(() => logger);
      const redis = buildRedis();
      redis.incr.mockResolvedValue(LOCKOUT_THRESHOLD + 1);
      redis.ttl.mockRejectedValue(new Error("ECONNRESET"));

      await expect(reserveLoginAttempt(email, redis)).rejects.toMatchObject({
        statusCode: 429,
      });
      jest.restoreAllMocks();
    });

    it("uses sha256 hash of the lowercased trimmed email as the key", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(1);
      await reserveLoginAttempt("  Victim@Example.COM  ", redis);
      const sameEmailRedis = buildRedis();
      sameEmailRedis.incr.mockResolvedValue(1);
      await reserveLoginAttempt("victim@example.com", sameEmailRedis);
      expect(redis.incr.mock.calls[0][0]).toBe(
        sameEmailRedis.incr.mock.calls[0][0],
      );
    });
  });

  describe("resetLockout", () => {
    it("deletes the counter key", async () => {
      const redis = buildRedis();
      redis.del.mockResolvedValue(1);
      await resetLockout(email, redis);
      expect(redis.del).toHaveBeenCalledWith(
        expect.stringMatching(/^auth:lockout:[a-f0-9]{64}$/),
      );
    });

    it("does nothing when redis is closed", async () => {
      const redis = buildRedis({ isOpen: false });
      await resetLockout(email, redis);
      expect(redis.del).not.toHaveBeenCalled();
    });

    it("fails open when redis throws", async () => {
      const redis = buildRedis();
      redis.del.mockRejectedValue(new Error("ECONNREFUSED"));
      await expect(resetLockout(email, redis)).resolves.toBeUndefined();
    });
  });

  describe("end-to-end with a faux Redis", () => {
    const makeFauxRedis = (): MockRedis => {
      const store = new Map<string, number>();
      const redis = {
        isOpen: true,
        incr: jest.fn(async (key: string) => {
          const next = (store.get(key) ?? 0) + 1;
          store.set(key, next);
          return next;
        }),
        expire: jest.fn(async () => true),
        ttl: jest.fn(async (key: string) => (store.has(key) ? 900 : -2)),
        del: jest.fn(async (key: string | string[]) => {
          const keys = Array.isArray(key) ? key : [key];
          let n = 0;
          for (const k of keys) if (store.delete(k)) n += 1;
          return n;
        }),
      } as MockRedis;
      return redis;
    };

    it("judges the threshold's worth of attempts, refuses the next, and unlocks on reset", async () => {
      const redis = makeFauxRedis();

      for (let i = 0; i < LOCKOUT_THRESHOLD; i += 1) {
        await expect(
          reserveLoginAttempt(email, redis),
        ).resolves.toBeUndefined();
      }

      await expect(reserveLoginAttempt(email, redis)).rejects.toMatchObject({
        statusCode: 429,
      });

      await resetLockout(email, redis);

      await expect(reserveLoginAttempt(email, redis)).resolves.toBeUndefined();
    });

    it("lets at most the threshold through when the attempts arrive together", async () => {
      const redis = makeFauxRedis();

      const outcomes = await Promise.all(
        Array.from({ length: 30 }, () =>
          reserveLoginAttempt(email, redis).then(
            () => "judged",
            () => "refused",
          ),
        ),
      );

      expect(outcomes.filter((o) => o === "judged")).toHaveLength(
        LOCKOUT_THRESHOLD,
      );
    });
  });
});
