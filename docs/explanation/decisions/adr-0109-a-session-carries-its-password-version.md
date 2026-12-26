# ADR-0109 — A session carries the version of the password it was opened with

- **Status:** Accepted
- **Date:** 2026-12-08
- **Related:** issue #387 (finding Z1, graded P2 by the dated run of 2026-12-04,
  `audit-2026-12-04.md` § 4.4). Completes
  [ADR-0097](./adr-0097-a-password-reset-or-change-ends-every-other-session.md), whose guarantee a
  race could slip past.
- **Origin:** the owner chose a password version over locks on the user row, in the plan for #387
  on 2026-12-08.

> **Status note (2026-12-18).** Amended by
> [ADR-0120](./adr-0120-an-organization-switch-rotates-the-callers-session.md) (K3 of the dated run
> of 2026-12-16): a switch now needs the caller's refresh cookie and rotates it, so its new token
> carries that cookie's version, not the access token's (decision 2's switch bullet), and it ends
> no other session. Decision 4 stands: a switch still refuses an access token whose `pv` is behind
> the user's, before anything else.

> **Status note (2026-12-23).** A pending email change carries the version too
> ([ADR-0125](./adr-0125-an-email-change-carries-its-password-version.md)).

> **Status note (2026-12-26).** An invite carries the version too, and sending one refuses an access token whose
> `pv` is behind the user's, as a switch does ([ADR-0144](./adr-0144-an-invite-ends-with-its-senders-right-to-invite.md)).

> **Status note (2026-12-25).** The third option below is still not taken: the gap it would narrow is finding K4 (#422), which
> is accepted. Comparing `pv` in `authMiddleware` covers a password change or reset only: an access token also outlives a
> logout, a session limit and a session ended from the list (ADR-0131). It also needs the frontend first. From reading its proxy, a
> request in flight during the change would get a 401, fail to refresh with the cookie the change has just replaced, and
> clear the new cookies, so the user's own password change would sign them out.

---

## Context

ADR-0097 ends every other session when a password is reset or changed: inside the change's
transaction, one `UPDATE refresh_tokens SET revoked_at` under read committed. That statement sees
only the tokens committed before it ran. Three paths insert a refresh token outside its view:

- **A login** that read the old hash, verified it, and saved its token after the `UPDATE`. The
  dated run of 2026-12-04 reproduced it in 20 of 20 trials: one change, six old-password logins
  over 400 ms, and at least one cookie still refreshed. An attacker holding the old password can
  retry logins until one lands.
- **A refresh rotation** that locked its own token row: the change's `UPDATE` waits on that lock,
  then skips the row rotation has just revoked, and never sees the token rotation inserted.
- **An organization switch**, authenticated by an access token from before the change (which lives
  out `ACCESS_TOKEN_TTL_SEC`, as ADR-0097 accepts): it mints a 30-day refresh token the change
  never saw.

## Decision

1. **The user carries a password version.** `users.password_version`, an integer, starts at 0 and
   is bumped by every password write, in SQL (`password_version = password_version + 1`), by
   `UserRepositorySequelize.save` whenever the password is among the changed fields, and only inside
   a transaction, so the write, the bump and the reload see one another and no one else's. Atomic,
   so two racing writes bump it twice. A change whose save does not land exactly one above the
   version it read refuses as a wrong current password and rolls back: a reset or another change
   committed after its current password was checked, and it would otherwise undo it.
2. **Every refresh token carries the version it was issued under**
   (`refresh_tokens.password_version`), and `IssueRefreshToken` requires it:
   - a login stamps the version read in the same row as the hash it verified;
   - a registration stamps the new user's 0;
   - a change stamps the version its own save returned, so its new session is the one that holds;
   - a rotation carries the existing token's version;
   - an organization switch stamps the version its access token was signed under, the `pv` claim,
     never the user's current one.
3. **A refresh refuses a stale version.** `RotateRefreshToken` compares the token's version with
   the user's, read in its own transaction; a mismatch revokes the family and answers 401, logged
   at warn as `auth.refresh.stale_password_version`, apart from an ordinary ended session. A token
   that lost the race is refused at its first refresh.
4. **The access token carries `pv`.** A token signed before this change has none and reads as 0.
   `authMiddleware` passes it to the request and still lets an access token live out its TTL
   (ADR-0097). An organization switch refuses an access token whose `pv` is behind the user's,
   with 401 and before revoking anything: each switch signs a fresh access token, so otherwise a
   token from the old password could renew itself, and end the user's other sessions, without
   limit.

## Options considered

- **Lock the user row** in login, switch and rotation, and lock it first in change and reset.
  Rejected by the owner: it reverses ADR-0097's lock order (sessions before the user row), and
  rotation already locks its token row before it reads the user, so a change and a rotation would
  deadlock unless rotation's order changed too. It also serialises a user's logins.
- **A fingerprint of the password hash** stored on each token. Rejected: a derivative of the hash in
  a second table, for what an integer does.
- **Refuse a stale access token in `authMiddleware`.** Not taken here: it would shorten what
  ADR-0097 accepted, an access token living out its TTL. The one route that would let such a token
  outlive its TTL, the switch, refuses it.

## Consequences

- No session opened with an old password can refresh after a change or reset commits, however the
  requests interleave. `revokeAllForUser` still ends the sessions it sees; the version ends the
  ones it cannot.
- Two columns, both `NOT NULL DEFAULT 0`: every session from before reads valid, and neither table
  is rewritten.
- A new path that issues a refresh token must stamp the version of the password it verified; the
  required field makes the compiler ask.
- A user who changes their password and switches organization before their access token next
  refreshes gets 401 from the switch, since that access token still holds the old version. The
  frontend's proxy reads a 401 as a dead session; refreshing once after a change avoids it.
- During a rolling deploy, an instance on the old code issues tokens at version 0 and checks none;
  the migration runs before the new code serves.

## Enforcement

- `__tests__/integration/api/auth-session-password-version.test.ts`: a login racing a change, and
  one racing a reset, return cookies that answer 401; a session behind the user's version answers
  401 and its family ends; a switch with an access token from before a change answers 401 and ends
  nothing; the changing session and a fresh login still refresh.
- `__tests__/integration/features/auth/UserRepositorySequelize.integration.test.ts`: the bump is
  atomic across two overlapping transactions, only a password write bumps it, and a password save
  outside a transaction is refused.
- Unit tests of the issuers, of `RotateRefreshToken` and of `JwtTokenProvider`.

## Links

- `src/migrations/20261208000001-sessions-carry-password-version.cjs`
- `src/features/shared/auth/application/use-cases/{LoginUser,RegisterUser,ChangePassword,RotateRefreshToken,SwitchOrganization,IssueRefreshToken}.ts`
- `src/features/shared/auth/infrastructure/persistence/UserRepositorySequelize.ts`;
  `src/features/shared/auth/infrastructure/providers/JwtTokenProvider.ts`;
  `src/features/shared/auth/infrastructure/http/authMiddleware.ts`
