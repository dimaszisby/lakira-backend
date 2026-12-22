# ADR-0116 — A refused password attempt is a domain error, counted by the use case

- **Status:** Accepted
- **Date:** 2026-12-14
- **Related:** issue #320 (finding R7, the part the dated run of 2026-11-14 left open). Extends
  [ADR-0068](./adr-0068-the-application-layer-raises-domain-errors.md) (the kinds a domain error
  has, and its decision 4 on the login lockout) and amends where the count of
  [ADR-0032](./adr-0032-account-lockout-redis-sliding-window.md) (the login lockout) and
  [ADR-0098](./adr-0098-credential-changes-ask-for-the-current-password.md) (the credential routes'
  counter) is taken. Keeps the reserve-before-judging order of #386 and the equal timing of
  [ADR-0111](./adr-0111-credential-limits-and-equal-timing.md).
- **Origin:** the plan of #320 PR 1, approved by the owner on 2026-12-14

---

## Context

Audit R7 (2026-09-29) found the lockout policy in the HTTP controller. ADR-0068 moved the
counting of failures into `LoginUser`. Then #386 moved the count back to the edge, because a
failure counted after the password was judged let parallel guesses through. It left the controller
reserving each attempt itself, and two helpers, `reserveAttempt` and `reserveCredentialAttempt`,
that set `Retry-After` on the counter's `AppError` 429. That was R7's third part again: whether an
attempt may be judged at all was decided at the edge, in HTTP terms.

The three counter modules also lived in `infrastructure/http/` though none of them is HTTP. They
are a Redis adapter behind a port.

## Decision

1. **A refusal past the limit is a domain error.** `DomainErrorKind` gains `too_many_attempts`.
   `TooManyAttemptsError` carries `retryAfterSeconds`, the counter's window. The error handler
   maps the kind to 429 in `DOMAIN_ERROR_STATUS`, and sets `Retry-After` from the error. The
   counter throws it in place of `AppError(…, 429)`.
2. **The use case reserves the attempt, before it judges it.** `LoginAttemptsPort` and
   `CredentialAttemptsPort` gain `reserve`. `LoginUser` reserves first, under the address as it
   was typed, before it looks the user up. `ConfirmCurrentPassword` reserves before it compares.
   Both clear the count once the password is verified, as before. An attempt is still counted
   before it is judged, so #386's guarantee holds: at most the threshold is judged in a window,
   however the guesses are sent.
3. **The controller counts nothing.** `reserveAttempt` and `reserveCredentialAttempt` are gone,
   and `loginLockout` and `credentialAttempts` leave the feature's surface. A refusal reaches the
   error handler like any other domain error.
4. **The counters live in `infrastructure/providers/`**: `attemptCounter.ts`, `loginLockout.ts`
   and `credentialAttempts.ts`.

## Options considered

- **Keep the edge's reservation and only swap the error class.** This removes the `AppError` but
  not the policy at the edge, which is what R7 named.
- **Count after judging, in the use case.** That is ADR-0068's first version, and #386 showed it
  lets parallel guesses through.
- **A status code on the domain error.** The kinds exist so that the inner layers name what
  happened and the edge picks the status. A status on the error would undo ADR-0068.

## Consequences

- No response changes. The lockout still answers 429 with `Retry-After: 900` and the same
  messages. Neither integration lockout suite changed what it asserts; the credential suite's
  only edit is the import path of the counter's client type, which moved.
- What runs before the reservation is now the application's own. On a credential route, the
  user's row is read before the attempt is counted; that read was already made before the
  password check, and it judges nothing.
- A new path that checks a password goes through `ConfirmCurrentPassword`, or reserves through
  its port first, as `LoginUser` does.

## Verification

- `__tests__/unit/features/auth/application/LoginUser.test.ts` and
  `ConfirmCurrentPassword.test.ts`: the reservation comes first, and a refusal skips the lookup
  and the comparison.
- `__tests__/unit/shared/middleware/domain-error-envelope.test.ts`: the kind answers 429 with
  `Retry-After`.
- `__tests__/integration/api/auth-lockout.test.ts`, against Redis: it runs only with
  `ENABLE_REDIS_INTEGRATION=true`, which the integration job in CI sets. It holds the 429, the
  header, and 5 of 30 parallel guesses judged.
- `__tests__/integration/api/auth-credential-changes.test.ts`, against an in-memory store
  behind the same counter: the 429, the header, and 5 of 10 parallel guesses judged.
