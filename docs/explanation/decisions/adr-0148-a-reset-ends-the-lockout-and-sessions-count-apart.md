# ADR-0148 — A reset ends the sign-in lockout, and password checks are counted per session

- **Status:** Accepted
- **Date:** 2026-12-27
- **Related:**
  - findings `SEC-20261226-003` and `SEC-20261226-004` of the security audit of 2026-12-26 (both Low), tracked
    as repository security advisories GHSA-64rf-vw2r-xwv3 and GHSA-39mx-v4vq-3wqr rather than issues
    (`docs/reference/issue-tracker.md`).
  - Amends [ADR-0032](./adr-0032-account-lockout-redis-sliding-window.md) (what clears the sign-in lockout),
    [ADR-0098](./adr-0098-credential-changes-ask-for-the-current-password.md) (what wrong current passwords are
    counted by) and [ADR-0131](./adr-0131-a-user-lists-and-ends-their-own-sessions.md) (whether an access token
    names its session).
  - Keeps the order of [ADR-0116](./adr-0116-a-refused-password-attempt-is-a-domain-error.md): an attempt is
    counted before it is judged.
- **Origin:** the owner approved the plan for both advisories on 2026-12-27.

> **Status note (2026-12-30).** Two statements are too narrow (#550).
>
> - Decision 2: the newest email holds a working link unless that link was used, or voided by a password or address change.
> - Decision 4: five routes ask for the current password. The fifth makes a member an owner
>   ([ADR-0154](./adr-0154-an-organization-may-have-several-owners.md)). It shares the count and the limit of the others.

---

## Context

The API counts attempts so that a password cannot be guessed and an inbox cannot be filled. A count also refuses
the account's owner once it is full, so what it is counted by decides who can be refused.

- The sign-in lockout is counted by address. Only a correct sign-in cleared it, and not a completed reset.
- Reset requests are counted by address, 3 an hour, while a reset link works for 15 minutes.
- Wrong current passwords were counted by user, so every session of the user had one count between them. The
  request limit on those routes was shared the same way.

## Decision

**The owner of an account can always get back in through a reset, and no session can keep another from being
ended.**

1. **A completed reset clears the sign-in lockout of the account's address,** after it commits. A reset proves
   control of the inbox and sets a new password, so the guesses counted before it are at the old one.
2. **The window of the per-address reset limit is no longer than a reset link's life:** 15 minutes for both. A
   request that is refused then means that the newest email still holds a working link, whoever asked for it. The
   answer says to use it, in the same words for every address. The count stays 3
   (`RATE_LIMIT_PASSWORD_RESET_EMAIL_MAX`).
3. **An access token names its session** in a `sid` claim: the token family's id, which `GET /auth/sessions`
   already returns. A sign-in, a registration, a refresh and an organization switch all set it. It is read for
   counting only, and grants nothing.
4. **Wrong current passwords are counted by user and session,** still 5 in 15 minutes, over the four routes that
   ask for one.
5. **The request limit on those routes is counted by user and session too,** in `credentialRateLimiter`, with
   `RATE_LIMIT_USER_MAX`: a password change, the list of sessions, and both ways to end one. An email change keeps
   its own limit per user, since it bounds how much mail goes to addresses the caller names.

Decision 4 does not make guessing easier. A session is opened with the password, and a refresh or a switch
continues the same one, so nobody gets a new count without knowing what they would be guessing.

## Options considered

- **Count reset requests by address and client, with a higher total for the address.** Rejected: the total can be
  used up from several clients, and it needs a setting of its own. Decision 2 holds however many clients ask.
- **Name the session by the refresh cookie,** as ADR-0131 does for the list. Rejected: a request that leaves the
  cookie out would need a count to fall back on, shared by every other one that does. The frontend sends the cookie
  to one of the four routes.
- **Keep one count per user, and say so in `SECURITY.md`.** Rejected: ending a session is what a user does when one
  of them is not theirs.
- **A total per user above the count per session.** Rejected: it would be one shared count again.
- **Sign the user in when the reset completes.** Rejected: the reset link would then open a session by itself.

## Consequences

- An address can get 12 reset emails an hour, where it was 3. One client still sends 10 an hour at most.
- The sign-in lockout itself is unchanged, and failing again after a reset starts a new one. `SECURITY.md` lists it.
- Two copies of one session share its count. Signing out ends both, and signing in again starts a new count.
- A token signed before this has no `sid`. It works until it expires, and is counted per user, as before.
- After a password change the caller's access token keeps the id of the session it replaced, until the next refresh.
- An access token is about 45 bytes longer.
- Ending an access token with its session would now need only a check of `sid`. That is still not done, for the
  reasons ADR-0131 gives.

## Enforcement

- `__tests__/integration/api/auth-lockout.test.ts`, against Redis: a completed reset clears the lockout, and a
  refused one does not.
- `__tests__/integration/api/auth-credential-changes.test.ts`: one session's count leaves another's alone, and the
  four routes share one within a session.
- `__tests__/integration/api/auth-sessions.test.ts`: `sid` in each of the four tokens.
- `__tests__/unit/shared/middleware/rate-limiter.test.ts`: the limiter's key, and a reset window no longer than a
  link's life.
- `__tests__/unit/architecture.test.ts`: `credentialRateLimiter` runs after `authMiddleware`.
- The compiler asks for the session's id when a token is signed.
