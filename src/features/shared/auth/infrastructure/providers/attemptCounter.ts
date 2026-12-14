import { TooManyAttemptsError } from "@/shared/domain/errors/DomainError.js";
import logger from "@/utils/logger.js";

export interface LockoutRedisClient {
  readonly isOpen: boolean;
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

export type AttemptCounterOptions = {
  /** The Redis key for a subject. Never an address in clear (ADR-0032). */
  keyOf: (subject: string) => string;
  threshold: number;
  ttlSeconds: number;
  /** The refusal's message once the threshold is reached. */
  message: string;
  events: { triggered: string; unavailable: string };
  /** What the `triggered` line names the subject by: an id or a hash, never an address. */
  meta: (subject: string) => Record<string, unknown>;
};

export type AttemptCounter = {
  /**
   * Counts this attempt before it is judged, and refuses it with a
   * `TooManyAttemptsError` once the count passes the threshold. Concurrent attempts each take a number, so at
   * most `threshold` of them are ever judged in one window; a verified one calls
   * `reset`. Reading the count, then recording a failure after the judgment, let
   * parallel guesses all read the same count (credential-changes D-04, #386).
   */
  reserve(subject: string, redis: LockoutRedisClient): Promise<void>;
  reset(subject: string, redis: LockoutRedisClient): Promise<void>;
};

/**
 * Counts attempts per subject in a fixed window that starts at the first, and
 * refuses past the threshold with a `TooManyAttemptsError`, which the edge answers
 * as 429 with `Retry-After` set to the window (ADR-0116). The first `threshold` attempts are judged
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
        // The window exists, with its expiry, before anything is counted in it:
        // an INCR that created the key and an EXPIRE that was lost after it left
        // a count that never aged out (#317 Y5). NX leaves a running window alone.
        await redis.set(key, "0", { EX: options.ttlSeconds, NX: true });
        count = await redis.incr(key);
        if (count === 1) {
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
        throw new TooManyAttemptsError(options.message, options.ttlSeconds);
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
