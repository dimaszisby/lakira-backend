import { hashEmail } from "@/utils/email-hash.js";
import {
  makeAttemptCounter,
  type LockoutRedisClient,
} from "./attemptCounter.js";

export type { LockoutRedisClient } from "./attemptCounter.js";

// Semantics: each attempt is counted before it is judged. The first
// LOCKOUT_THRESHOLD attempts in a window are judged (a wrong one answers 401);
// the next, and every one after it within the TTL, is refused with 429 and no
// password comparison. Parallel guesses each take a number, so at most
// LOCKOUT_THRESHOLD are judged however they are sent (#386). A verified
// password clears the count.
export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_TTL_SECONDS = 15 * 60;

const loginCounter = makeAttemptCounter({
  keyOf: (email) => `auth:lockout:${hashEmail(email)}`,
  threshold: LOCKOUT_THRESHOLD,
  ttlSeconds: LOCKOUT_TTL_SECONDS,
  message: "Too many failed login attempts. Please try again later.",
  events: {
    triggered: "auth.lockout.triggered",
    unavailable: "auth.lockout.redis_unavailable",
  },
  meta: (email) => ({ emailHash: hashEmail(email) }),
});

export const reserveLoginAttempt = (
  email: string,
  redis: LockoutRedisClient,
): Promise<void> => loginCounter.reserve(email, redis);

export const resetLockout = (
  email: string,
  redis: LockoutRedisClient,
): Promise<void> => loginCounter.reset(email, redis);
