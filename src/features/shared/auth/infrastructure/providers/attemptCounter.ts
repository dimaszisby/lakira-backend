import { env } from "@/config/envManager.js";
import { TooManyAttemptsError } from "@/shared/domain/errors/DomainError.js";
import logger from "@/utils/logger.js";
import { withinDeadline } from "@/utils/redis-deadline.js";
import { FixedWindowCounts } from "@/utils/fixed-window-counts.js";

export interface LockoutRedisClient {
  /** Connected and not reconnecting: a command sent now is answered (ADR-0121). */
  readonly isReady: boolean;
  /** `SET key value EX seconds NX`: creates the key with its expiry, or leaves it. */
  set(
    key: string,
    value: string,
    options: { EX: number; NX: true },
  ): Promise<unknown>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  /** Seconds left on the key; -1 when it has none, -2 when it does not exist. */
  ttl(key: string): Promise<number>;
  del(key: string | string[]): Promise<unknown>;
}

export type AttemptCounterOptions<Subject> = {
  /** The Redis key for a subject. Never an address in clear (ADR-0032). */
  keyOf: (subject: Subject) => string;
  threshold: number;
  ttlSeconds: number;
  /** The refusal's message once the threshold is reached. */
  message: string;
  events: { triggered: string; unavailable: string };
  /** What the `triggered` line names the subject by: an id or a hash, never an address. */
  meta: (subject: Subject) => Record<string, unknown>;
};

export type AttemptCounter<Subject> = {
  /**
   * Counts this attempt before it is judged, and refuses it with a
   * `TooManyAttemptsError` once the count passes the threshold. Concurrent attempts each take a number, so at
   * most `threshold` of them are ever judged in one window; a verified one calls
   * `reset`. Reading the count, then recording a failure after the judgment, let
   * parallel guesses all read the same count (credential-changes D-04, #386).
   */
  reserve(subject: Subject, redis: LockoutRedisClient): Promise<void>;
  reset(subject: Subject, redis: LockoutRedisClient): Promise<void>;
};

/**
 * Counts attempts per subject in a fixed window that starts at the first, and
 * refuses past the threshold with a `TooManyAttemptsError`, which the edge answers
 * as 429 with `Retry-After` set to the window (ADR-0116). The first `threshold` attempts are judged
 * as the route judges any; the next, and every one after it within the window,
 * gets the 429. The login lockout (ADR-0032) and the credential counter
 * (credential-changes D-04) are built on it.
 *
 * While Redis is not ready, or does not answer within `REDIS_COMMAND_DEADLINE_MS`,
 * the attempt is counted in this process's memory instead, in the same window,
 * as the rate limiters do (ADR-0121): the bound holds per instance rather than
 * not at all. The switch is logged once, not once per attempt. Under
 * `DISABLE_RATE_LIMITING`, which startup refuses in production and staging, an
 * attempt Redis cannot count is let through uncounted, as before ADR-0121: a
 * contract or fuzzing run with no Redis guesses wrong passwords by design.
 */
export const makeAttemptCounter = <Subject = string>(
  options: AttemptCounterOptions<Subject>,
): AttemptCounter<Subject> => {
  // The memory stands in for one Redis client: the process has one, and a test
  // that builds its own client starts from nothing.
  type Fallback = { memory: FixedWindowCounts; inMemory: boolean };
  const fallbacks = new WeakMap<LockoutRedisClient, Fallback>();
  const fallbackFor = (redis: LockoutRedisClient): Fallback => {
    let fallback = fallbacks.get(redis);
    if (!fallback) {
      fallback = {
        memory: new FixedWindowCounts(options.ttlSeconds * 1000),
        inMemory: false,
      };
      fallbacks.set(redis, fallback);
    }
    return fallback;
  };

  const toMemory = (fallback: Fallback, op: string, err?: unknown) => {
    if (fallback.inMemory) return;
    fallback.inMemory = true;
    logger.warn(options.events.unavailable, {
      op,
      // The error itself, reduced by the logger (log-and-ci-leaks D-01).
      ...(err !== undefined && { err }),
    });
  };

  /** 0, never refused, when rate limiting is off for a contract or fuzzing run. */
  const countInMemory = ({ memory }: Fallback, key: string): number =>
    env.DISABLE_RATE_LIMITING ? 0 : memory.hit(key).count;

  /** Counts in Redis, writing each count it reads into `seen` as it goes. */
  const countInRedis = async (
    redis: LockoutRedisClient,
    key: string,
    seen: { count: number },
  ): Promise<void> => {
    // The window exists, with its expiry, before anything is counted in it:
    // an INCR that created the key and an EXPIRE that was lost after it left
    // a count that never aged out (#317 Y5). NX leaves a running window alone.
    await redis.set(key, "0", { EX: options.ttlSeconds, NX: true });
    seen.count = await redis.incr(key);
    if (seen.count === 1) {
      // The window may have ended between the SET and the INCR, so the INCR
      // made a key with no expiry; give it the window it should have.
      await redis.expire(key, options.ttlSeconds);
    } else if ((await redis.ttl(key)) === -1) {
      // A key with no expiry: the window ended between the SET and the INCR
      // and the EXPIRE after it was lost, or the key is from before the SET.
      // Checked at every count, not only past the threshold, so failures
      // never add up across windows (#386 review L-1, #317 review L1).
      await redis.expire(key, options.ttlSeconds);
    }
  };

  return {
    async reserve(subject, redis) {
      const key = options.keyOf(subject);
      const fallback = fallbackFor(redis);
      const seen = { count: 0 };
      if (!redis.isReady) {
        toMemory(fallback, "reserve");
        seen.count = countInMemory(fallback, key);
      } else {
        try {
          await withinDeadline(countInRedis(redis, key, seen));
          fallback.inMemory = false;
        } catch (err) {
          toMemory(fallback, "reserve", err);
          // A refusal already counted in Redis still refuses; otherwise this
          // attempt is counted here.
          if (seen.count <= options.threshold) {
            seen.count = countInMemory(fallback, key);
          }
        }
      }
      if (seen.count > options.threshold) {
        if (seen.count === options.threshold + 1) {
          logger.warn(options.events.triggered, options.meta(subject));
        }
        throw new TooManyAttemptsError(options.message, options.ttlSeconds);
      }
    },

    async reset(subject, redis) {
      const key = options.keyOf(subject);
      const fallback = fallbackFor(redis);
      // Both: a count left in memory from an outage is this subject's too.
      fallback.memory.forget(key);
      if (!redis.isReady) return;
      try {
        await withinDeadline(redis.del(key));
      } catch (err) {
        toMemory(fallback, "reset", err);
      }
    },
  };
};
