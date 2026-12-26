# ADR-0032 — Account lockout: Redis sliding window vs express-brute

- **Status:** Accepted
- **Date:** 2026-05-18
- **Origin:** `ADR-001` in the Production readiness kit — [`production-readiness`](../../internal/initiatives/production-readiness/decisions.md)

> **Status note (2026-12-27).** Decision 4 is amended by
> [ADR-0148](./adr-0148-a-reset-ends-the-lockout-and-sessions-count-apart.md): a completed
> password reset clears the count too.

> **Status note (2026-12-14).** The count is taken by `LoginUser`, not the edge: it reserves
> through `LoginAttemptsPort` before it looks the address up, and the refusal is a
> `TooManyAttemptsError` that the error handler answers 429 with `Retry-After` (#320 R7,
> [ADR-0116](./adr-0116-a-refused-password-attempt-is-a-domain-error.md)). `loginLockout.ts`
> and its test are under `infrastructure/providers/` now; the Implementation line below names
> the path and functions of the first version.

> **Status note (2026-12-07).** Decisions 3 and 4 are amended by #386 (Q1 of the dated run of
> 2026-12-04): parallel wrong guesses all read the same count when it was checked first and recorded
> after bcrypt, so 30 at once were all judged. Each attempt is now counted before it is judged, the
> way the credential routes count (credential-changes D-04): `reserveLoginAttempt` in
> `loginLockout.ts`, an INCR at the edge, answers 429 with `Retry-After` past 5 in the window, so at
> most 5 are judged however they are sent. The window starts at the first attempt, and a refused key
> found with no expiry is given one. `LoginUser` clears the count once the password is verified,
> before the membership check, so only wrong guesses keep counting. `checkLockout` and
> `recordFailedAttempt` are gone. Decision 5 holds when Redis errors; a closed client lets the
> attempt through without a line of its own.

> **Status note (2026-12-18).** Decision 5 is amended by
> [ADR-0121](./adr-0121-a-rate-limiter-counts-in-memory-while-redis-is-not-ready.md) (#420): while
> Redis is not ready, errors, or does not answer within 500 ms, an attempt is counted in the
> process's memory, in the same window, and refused past the threshold. The lockout holds per
> instance instead of not at all, and the switch is logged once, not per attempt.

---

## Context

The audit flagged no per-account brute-force protection ([P1-4.4]). The existing rate limiters (global, user, analytics) are IP-based or user-ID-based via `express-rate-limit` + Redis. A per-email lockout is a different concern — it targets credential-stuffing attacks that stay under the per-IP limit by distributing across IPs.

## Decision

1. Use a lightweight Redis sliding-window counter (INCR + EXPIRE) rather than adding `express-brute` as a dependency.
2. Key: `auth:lockout:<sha256(email)>` — hash the email to avoid storing PII in Redis.

   > **2026-10-16:** the rule now covers the rate-limiter keys as well. The password-reset and
   > email-verification limiters key on `hashEmail` too
   > (`<prefix>:email:<sha256>`), and `__tests__/unit/architecture.test.ts` fails on a limiter key
   > that interpolates an address any other way
   > ([`log-redaction-coverage` D-15](../../internal/initiatives/log-redaction-coverage/decisions.md);
   > register row B-19).

3. Threshold: 5 failures in 15 minutes → 429.
4. Reset on success (DEL key).
5. Graceful degradation: if Redis is unreachable, log a warning and allow the login attempt (don't block auth because the lockout store is down).

**Implementation:** `src/features/shared/auth/infrastructure/http/loginLockout.ts` — `checkLockout` / `recordFailedAttempt` / `resetLockout`, wired into the login controller. Unit coverage in `__tests__/unit/features/auth/infrastructure/http/loginLockout.test.ts`; integration coverage (gated by `ENABLE_REDIS_INTEGRATION`) in `__tests__/integration/api/auth-lockout.test.ts`.

## Options considered

- _`express-brute` package._ Rejected: last published 2019; adds a dependency for something achievable with 20 lines of Redis calls. The existing `ioredis` client already covers the need.
- _In-memory counter._ Rejected: doesn't survive process restarts; doesn't work across horizontally scaled instances.

## Consequences

- New Redis key namespace `auth:lockout:*`.
- Monitoring: the `auth.lockout.triggered` log event can feed alerting.
- If Redis is down, lockout silently disables — acceptable tradeoff since the IP-based rate limiter is still active.

## Links

- `docs/internal/audits/saas-readiness/audit-2026-05-01.md` § 4.4
- `production-readiness-plan.md` § Phase C

---
