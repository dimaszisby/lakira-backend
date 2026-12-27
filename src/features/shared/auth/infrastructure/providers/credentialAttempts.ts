import type { CredentialAttemptSubject } from "../../application/ports/CredentialAttemptsPort.js";
import { makeAttemptCounter } from "./attemptCounter.js";
import { LOCKOUT_THRESHOLD, LOCKOUT_TTL_SECONDS } from "./loginLockout.js";

/**
 * Wrong current passwords at the credential routes, per user and session
 * (credential-changes D-04, ADR-0148). Apart from the login lockout, so a typo in
 * settings never blocks signing in, and with its numbers, so a script riding a session
 * cannot grind guesses. A session is opened with the password, so nobody gets a new
 * count without it.
 */
export const credentialAttemptCounter =
  makeAttemptCounter<CredentialAttemptSubject>({
    keyOf: ({ userId, sessionId }) =>
      sessionId === null
        ? `auth:credential-attempts:${userId}`
        : `auth:credential-attempts:${userId}:${sessionId}`,
    threshold: LOCKOUT_THRESHOLD,
    ttlSeconds: LOCKOUT_TTL_SECONDS,
    message: "Too many incorrect passwords. Please try again later.",
    events: {
      triggered: "auth.credentials.attempts_exceeded",
      unavailable: "auth.credentials.redis_unavailable",
    },
    meta: ({ userId }) => ({ userId }),
  });
