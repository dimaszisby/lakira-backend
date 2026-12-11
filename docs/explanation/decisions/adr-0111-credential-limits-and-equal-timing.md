# ADR-0111 — Credentials are bounded, and an unknown address takes as long as a known one

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related:** issue #317 (findings Y9 and Y10 of the dated run of 2026-11-14,
  `audit-2026-11-14.md` § 4; restated by the runs of 2026-11-29 and 2026-12-04); kit
  `security-p3-2026-11-14`, D-03 and D-04. Extends
  [ADR-0032](./adr-0032-account-lockout-redis-sliding-window.md)'s lockout, which counts unknown and known addresses
  alike, to the time each answer takes
- **Origin:** the owner chose both in the plan for #317 on 2026-12-09

---

## Context

- **Y9.** Login returned at once for an unknown address and ran bcrypt for a known one.
  Forgot-password looked the address up, then, for a known one only, wrote a token and sent or
  published the email, all before it answered. The text of both answers was already the same for
  every address; the time was not.
- **Y10.** The username is bounded (ADR-0101); the email and the password were not. An email
  longer than the `VARCHAR(255)` column answered 500. bcrypt reads only the first 72 bytes of a
  password, so a longer one was accepted and silently cut: everything after byte 72 never
  mattered.

## Decision

1. **Login compares against a dummy hash for an unknown address,** made once per process by the
   same hasher, so it costs what a stored hash costs. If making it fails, the address is still
   refused with 401.
2. **Forgot-password answers 200 first** and does its work through `runInBackground`
   (ADR-0054). A failure there is logged and reported to Sentry by `reportError`, tagged
   `task: password-reset-request` and nothing else.
3. **An email is at most 254 characters** (RFC 5321's path limit), on every route that reads one,
   and in the spec.
4. **A new password is at most 72 bytes in UTF-8,** on register, change-password and
   reset-password: `zNewPassword`, over `NEW_PASSWORD_RULE` in
   `src/shared/constants/credential-rules.ts`. Login and the current-password field take any
   length, so a password set before the cap still signs in. bcrypt 6 does not stop at a NUL byte
   (checked), so 72 bytes is its only truncation.

## Options considered

- **Pad forgot-password to a fixed time.** Rejected: the floor would have to exceed the slowest
  send.
- **Cap login's password too.** Rejected by the owner: a user who registered with a longer
  password could no longer sign in.
- **Count the password in characters,** which the spec can state exactly. Rejected: 72 characters
  can be 288 bytes, so bcrypt would still cut it.

## Consequences

- With the queue off, a crash after forgot-password has answered loses the reset request; the user
  was told instructions were sent and asks again. With the queue on, the job is published before
  the work ends, as before. A failure no longer answers 500, so it reaches Sentry through
  `reportError` instead of the error handler.
- The first unknown-address login in each process makes the dummy hash as well as comparing it,
  about one bcrypt round more, once.
- The dummy hash uses the hasher's current cost; a stored hash at another cost would take another
  time. Every hash is at the same cost today.
- The spec says `maxLength: 72` and "at most 72 bytes in UTF-8": JSON Schema counts characters, so
  a client can check the bound but not the byte rule. The Schemathesis hook replaces a generated
  register password over 72 bytes, as it already matches the confirmation (#364).
- Registration still answers 409 for an address in use: an enumeration channel this does not
  close, bounded per IP per hour.

## Enforcement

- `__tests__/unit/features/auth/application/LoginUser.test.ts`: an unknown address is compared
  against the dummy hash, made once, and refused if the hash fails.
- `__tests__/unit/features/auth/infrastructure/http/controller.test.ts` › forgotPassword: the
  answer comes before the work, and a failure is reported without the address.
- `__tests__/integration/api/auth-password-reset.test.ts`: forgot-password answers while the send
  is held, and the email still arrives.
- `__tests__/unit/constants/credential-rules.test.ts` and
  `__tests__/integration/api/auth-credential-limits.test.ts`: the limits, in bytes, on each route.

## Links

- `src/shared/constants/credential-rules.ts`; `src/constants/zod/zod-rules.ts` (`zEmail`,
  `zNewPassword`)
- `src/features/shared/auth/application/use-cases/LoginUser.ts`
- `src/features/shared/auth/infrastructure/http/controller.ts` (`forgotPassword`)
