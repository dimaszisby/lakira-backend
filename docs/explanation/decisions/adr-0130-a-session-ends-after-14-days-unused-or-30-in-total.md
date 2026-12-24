# ADR-0130 — A session ends after 14 days unused, or 30 days in total

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:** issue #468; lakira-frontend#263 (finding S-17 of its security audit of 2026-11-28). Amends
  [ADR-0019](./adr-0019-refresh-token-storage-and-rotation.md) point 3, the token's lifetime. Builds on
  [ADR-0120](./adr-0120-an-organization-switch-rotates-the-callers-session.md), which keeps a switch in its family,
  and [ADR-0124](./adr-0124-a-session-family-rotates-and-ends-one-at-a-time.md), whose lock the new read is under
- **Origin:** the owner chose both limits, and the start date of existing sessions, on 2026-12-24

---

## Context

Each refresh issued a token good for a fresh 30 days. A session left alone ended after 30 days, but one in regular use
never did, so a refresh token stolen without being noticed could be kept alive for good. Neither limit was written down
as a decision.

OWASP ASVS 5.0 asks for a limit on inactivity (7.3.1), a limit on the whole session (7.3.2), and the reasons for both in
writing (7.1.1). NIST SP 800-63B-4 advises at most 30 days overall for a password-only sign-in, which is what this API has.

## Decision

1. **A session unused for 14 days ends.** `REFRESH_TOKEN_TTL_DAYS` keeps its meaning, how long one refresh token lasts,
   and its default goes from 30 to 14. Two weeks lets someone be away for a holiday without signing in again, and bounds
   how long a forgotten or shared device stays signed in.
2. **A session ends 30 days after its sign-in,** however much it is used: `SESSION_MAX_DAYS`, default 30, the most NIST
   advises. Startup refuses a total below the unused limit, which would then never be reached.
3. **The sign-in is the issue date of the family's first token,** read from the rows under the family's lock. A refresh and
   an organization switch stay in the family, so neither moves it. A token that continues a family takes the family's id
   and its start together, so no caller can pass one and forget the other.
4. **A token ends at the earlier of the two limits.** That date is stored as `expires_at`, and it is the refresh cookie's
   `Max-Age`. A refresh also works it out again from today's settings, so a token stored before the limits, or before one
   was lowered, is held to them.
5. **The refusal is an expired token's:** the same 401 and message, and the family is revoked. Clients change nothing.
6. **Existing sessions count from their real sign-in.** One signed in to 30 or more days before the deploy ends at its next
   refresh.
7. **A password change starts the count again.** It asks for the current password, and it already opened a new family
   (ADR-0097).

## Options considered

- **A start-date column on `refresh_tokens`.** Rejected: a migration and a backfill for a date the family already holds.
  While a deploy runs, the old code would also insert rows without it, and any default gives those sessions a wrong date.
- **A table of families** with a start and an end. Rejected, as in ADR-0124.
- **Count existing sessions from the deploy.** Rejected by the owner: nobody would be signed out by the total limit at the
  deploy, but a session already months old would last up to 30 days more.
- **Move only `expires_at` in a migration.** Rejected: a migration cannot read the settings, so a fork with other limits
  would get these.

## Consequences

- People sign in at least once every 30 days. At the first deploy, those already past a limit sign in again.
- **A deployment that sets `REFRESH_TOKEN_TTL_DAYS=30`, which `.env.example` shipped, keeps an unused limit of 30 days**
  until it changes the value to 14 or removes it. One that sets it above 30 does not start until `SESSION_MAX_DAYS` is at
  least as high.
- An access token issued just before a limit still lives out `ACCESS_TOKEN_TTL_SEC`, as ADR-0097 accepts for other endings.
- **A cleanup of old token rows must delete whole ended families, never the first rows of a live one:** the session would
  look younger than it is. Reuse detection already needs a live family's old rows (ADR-0019 point 5).
- A refresh makes one more read, on the connection it holds. It reads the family's rows by index: about 0.5 ms for a new
  session. For the largest a session can reach, 2,880 tokens from a refresh every 15 minutes for 30 days, it took about
  3 ms cached and 14 to 18 ms not, in a table of 576,000 rows.
- A session opened by an organization switch before ADR-0120 counts from that switch, which started a family of its own.
  Nothing links it to its sign-in.

## Enforcement

- `__tests__/integration/api/auth-session-limits.test.ts`, on the real database: both limits, on a refresh and on a switch;
  a token stored with a longer life; the cookie's `Max-Age`; the user's other session; a password change.
- `__tests__/unit/config/zodEnv.session-limits.test.ts`: the defaults and what startup refuses.
- The compiler asks for a continued family's start.

## Links

- `src/features/shared/auth/domain/entities/RefreshToken.ts` (`endOf`, `isPastLimits`)
- `src/features/shared/auth/application/use-cases/RotateRefreshToken.ts`
