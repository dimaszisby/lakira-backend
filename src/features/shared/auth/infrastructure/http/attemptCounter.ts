import AppError from "@/utils/AppError.js";
import logger from "@/utils/logger.js";

export interface LockoutRedisClient {
  readonly isOpen: boolean;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  /** Seconds left on the key; -1 when it has none, -2 when it does not exist. */
  ttl(key: string): Promise<number>;
  del(key: string | string[]): Promise<unknown>;
}

export type AttemptCounterOptions = {
  /** The Redis key for a subject. Never an address in clear (ADR-0032). */
  keyOf: (subject: string) => string;
  threshold: number;
  ttlSeconds: number;
  /** The 429's message once the threshold is reached. */
  message: string;
  events: { triggered: string; unavailable: string };
  /** What the `triggered` line names the subject by: an id or a hash, never an address. */
  meta: (subject: string) => Record<string, unknown>;
};

export type AttemptCounter = {
  /**
   * Counts this attempt before it is judged, and refuses it with 429 once the
   * count passes the threshold. Concurrent attempts each take a number, so at
   * most `threshold` of them are ever judged in one window; a verified one calls
   * `reset`. Reading the count, then recording a failure after the judgment, let
   * parallel guesses all read the same count (credential-changes D-04, #386).
   */
  reserve(subject: string, redis: LockoutRedisClient): Promise<void>;
  reset(subject: string, redis: LockoutRedisClient): Promise<void>;
};

/**
 * Counts attempts per subject in a fixed window that starts at the first, and
 * refuses with 429 past the threshold. The first `threshold` attempts are judged
 * as the route judges any; the next, and every one after it within the window,
 * gets the 429. Redis failing lets the request through (fail open), logged; a
 * closed client lets it through unlogged, since the client reports its own
 * disconnect and a line per attempt would flood the log. The login lockout
 * (ADR-0032) and the credential counter (credential-changes D-04) are built on it.
 */
export const makeAttemptCounter = (
  options: AttemptCounterOptions,
): AttemptCounter => {
  const logUnavailable = (op: string, err: unknown) => {
    logger.warn(options.events.unavailable, {
      op,
      // The error itself, reduced by the logger (log-and-ci-leaks D-01).
      err,
    });
  };

  return {
    async reserve(subject, redis) {
      let count = 0;
      try {
        if (!redis.isOpen) return;
        const key = options.keyOf(subject);
        count = await redis.incr(key);
        if (count === 1) {
          await redis.expire(key, options.ttlSeconds);
        } else if (count > options.threshold && (await redis.ttl(key)) === -1) {
          // The first attempt's EXPIRE was lost (a reset connection, a crash
          // between the two commands): without this the key never expires, and
          // the subject is refused until someone deletes it (#386 review L-1).
          await redis.expire(key, options.ttlSeconds);
        }
      } catch (err) {
        logUnavailable("reserve", err);
        // A refusal already counted still refuses; a failure before the count
        // was read lets the attempt through.
        if (count <= options.threshold) return;
      }
      if (count > options.threshold) {
        if (count === options.threshold + 1) {
          logger.warn(options.events.triggered, options.meta(subject));
        }
        throw new AppError(options.message, 429);
      }
    },

    async reset(subject, redis) {
      try {
        if (!redis.isOpen) return;
        await redis.del(options.keyOf(subject));
      } catch (err) {
        logUnavailable("reset", err);
      }
    },
  };
};
