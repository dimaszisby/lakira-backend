import { jest } from "@jest/globals";
import {
  reserveLoginAttempt,
  resetLockout,
  LOCKOUT_THRESHOLD,
  LOCKOUT_TTL_SECONDS,
  type LockoutRedisClient,
} from "@/features/auth/infrastructure/providers/loginLockout.js";
import { TooManyAttemptsError } from "@/shared/domain/errors/DomainError.js";
import logger from "@/utils/logger.js";

// The memory fallback reads `env.DISABLE_RATE_LIMITING` at each attempt; each
// test names it, whatever the run's own env file says.
jest.mock("@/config/envManager.js", () => {
  const actual = jest.requireActual("@/config/envManager.js") as {
    env: object;
  };
  return {
    ...actual,
    env: { ...actual.env, DISABLE_RATE_LIMITING: false },
  };
});
const { env: envMock } = jest.requireMock("@/config/envManager.js") as {
  env: { DISABLE_RATE_LIMITING: boolean };
};

type MockRedis = jest.Mocked<LockoutRedisClient> & { isReady: boolean };

const buildRedis = (overrides: Partial<MockRedis> = {}): MockRedis => {
  const client = {
    isReady: true,
    set: jest.fn<LockoutRedisClient["set"]>(),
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

    // #317 Y5: the expiry is set with the key, before the count, so an EXPIRE
    // lost after the INCR can no longer leave a count that never ages out.
    it("creates the window with its expiry before it counts", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(1);

      await reserveLoginAttempt(email, redis);

      expect(redis.set).toHaveBeenCalledWith(
        expect.stringMatching(/^auth:lockout:[a-f0-9]{64}$/),
        "0",
        { EX: LOCKOUT_TTL_SECONDS, NX: true },
      );
      expect(redis.set.mock.invocationCallOrder[0]).toBeLessThan(
        redis.incr.mock.invocationCallOrder[0],
      );
    });

    // #317 review L1: a key with no expiry below the threshold let failures add
    // up across windows; the check now runs at every count after the first.
    it("gives a key with no expiry one below the threshold too", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(2);
      redis.ttl.mockResolvedValue(-1);

      await expect(reserveLoginAttempt(email, redis)).resolves.toBeUndefined();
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

    // ADR-0116: a domain refusal, which the error handler answers 429 with Retry-After.
    it("refuses past the threshold with a TooManyAttemptsError", async () => {
      const redis = buildRedis();
      redis.incr.mockResolvedValue(LOCKOUT_THRESHOLD + 1);
      const err = await reserveLoginAttempt(email, redis).catch((e) => e);
      expect(err).toBeInstanceOf(TooManyAttemptsError);
      expect(err).toMatchObject({
        kind: "too_many_attempts",
        retryAfterSeconds: LOCKOUT_TTL_SECONDS,
      });
    });

    // #420, ADR-0121: while Redis is down or reconnecting the lockout holds per
    // instance, in memory, instead of not at all, and answers at once. Each
    // test names the switch, whatever the run's own env file says.
    const limiting = (on: boolean, body: () => Promise<void>) => async () => {
      envMock.DISABLE_RATE_LIMITING = !on;
      try {
        await body();
      } finally {
        envMock.DISABLE_RATE_LIMITING = false;
      }
    };

    it(
      "lets an attempt through uncounted under DISABLE_RATE_LIMITING",
      limiting(false, async () => {
        const redis = buildRedis({ isReady: false });

        for (let i = 0; i <= LOCKOUT_THRESHOLD + 1; i += 1) {
          await expect(
            reserveLoginAttempt(email, redis),
          ).resolves.toBeUndefined();
        }
      }),
    );

    it(
      "counts in memory while redis is not ready, and refuses past the threshold",
      limiting(true, async () => {
        const warn = jest
          .spyOn(logger, "warn")
          .mockImplementation(() => logger);
        const redis = buildRedis({ isReady: false });

        for (let i = 0; i < LOCKOUT_THRESHOLD; i += 1) {
          await expect(
            reserveLoginAttempt(email, redis),
          ).resolves.toBeUndefined();
        }
        await expect(reserveLoginAttempt(email, redis)).rejects.toBeInstanceOf(
          TooManyAttemptsError,
        );

        expect(redis.incr).not.toHaveBeenCalled();
        // The switch once, then the trigger: never a line per attempt.
        expect(warn.mock.calls.map(([event]) => event)).toEqual([
          "auth.lockout.redis_unavailable",
          "auth.lockout.triggered",
        ]);
        warn.mockRestore();
      }),
    );

    it(
      "counts in memory when redis does not answer in time",
      limiting(true, async () => {
        const redis = buildRedis();
        redis.set.mockReturnValue(new Promise(() => undefined));

        const start = Date.now();
        await expect(
          reserveLoginAttempt(email, redis),
        ).resolves.toBeUndefined();

        expect(Date.now() - start).toBeLessThan(2_000);
        // Counted: the rest of the window's budget is one fewer.
        redis.isReady = false;
        for (let i = 1; i < LOCKOUT_THRESHOLD; i += 1) {
          await reserveLoginAttempt(email, redis);
        }
        await expect(reserveLoginAttempt(email, redis)).rejects.toBeInstanceOf(
          TooManyAttemptsError,
        );
      }),
    );

    it(
      "forgets the memory's count on a reset",
      limiting(true, async () => {
        const redis = buildRedis({ isReady: false });
        for (let i = 0; i < LOCKOUT_THRESHOLD; i += 1) {
          await reserveLoginAttempt(email, redis);
        }

        await resetLockout(email, redis);

        await expect(
          reserveLoginAttempt(email, redis),
        ).resolves.toBeUndefined();
      }),
    );

    it("counts in memory, logged, when redis throws", async () => {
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
        kind: "too_many_attempts",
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
        kind: "too_many_attempts",
      });
      expect(redis.expire).not.toHaveBeenCalled();
    });

    it("still refuses a counted attempt when the window check fails", async () => {
      jest.spyOn(logger, "warn").mockImplementation(() => logger);
      const redis = buildRedis();
      redis.incr.mockResolvedValue(LOCKOUT_THRESHOLD + 1);
      redis.ttl.mockRejectedValue(new Error("ECONNRESET"));

      await expect(reserveLoginAttempt(email, redis)).rejects.toMatchObject({
        kind: "too_many_attempts",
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

    it("sends nothing while redis is not ready", async () => {
      const redis = buildRedis({ isReady: false });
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
    /** Keeps each key's count and whether it has an expiry, as Redis does. */
    const makeFauxRedis = (): MockRedis & { expiring: Set<string> } => {
      const store = new Map<string, number>();
      const expiring = new Set<string>();
      const redis = {
        isReady: true,
        expiring,
        set: jest.fn(
          async (
            key: string,
            value: string,
            opts: { EX: number; NX: true },
          ) => {
            if (opts.NX && store.has(key)) return null;
            store.set(key, Number(value));
            expiring.add(key);
            return "OK";
          },
        ),
        incr: jest.fn(async (key: string) => {
          const next = (store.get(key) ?? 0) + 1;
          store.set(key, next);
          return next;
        }),
        expire: jest.fn(async (key: string) => {
          expiring.add(key);
          return true;
        }),
        ttl: jest.fn(async (key: string) =>
          !store.has(key) ? -2 : expiring.has(key) ? 900 : -1,
        ),
        del: jest.fn(async (key: string | string[]) => {
          const keys = Array.isArray(key) ? key : [key];
          let n = 0;
          for (const k of keys) {
            if (store.delete(k)) n += 1;
            expiring.delete(k);
          }
          return n;
        }),
      } as unknown as MockRedis & { expiring: Set<string> };
      return redis;
    };

    // #317 Y5: an INCR then a lost EXPIRE left a count of 1 to the threshold that
    // never aged out; the sixth attempt, days later, was refused.
    it("keeps the window's expiry when the EXPIRE after the count is lost", async () => {
      jest.spyOn(logger, "warn").mockImplementation(() => logger);
      const redis = makeFauxRedis();
      redis.expire.mockRejectedValue(new Error("ECONNRESET"));

      await expect(reserveLoginAttempt(email, redis)).resolves.toBeUndefined();

      expect(redis.expiring.size).toBe(1);
      expect(await redis.ttl([...redis.expiring][0])).toBeGreaterThan(0);
    });

    it("judges the threshold's worth of attempts, refuses the next, and unlocks on reset", async () => {
      const redis = makeFauxRedis();

      for (let i = 0; i < LOCKOUT_THRESHOLD; i += 1) {
        await expect(
          reserveLoginAttempt(email, redis),
        ).resolves.toBeUndefined();
      }

      await expect(reserveLoginAttempt(email, redis)).rejects.toMatchObject({
        kind: "too_many_attempts",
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
