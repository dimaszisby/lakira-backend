# ADR-0131 — A user lists and ends their own sessions

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:** issue #469; lakira-frontend#263 (finding S-18 of its security audit of 2026-11-28). Builds on
  [ADR-0098](./adr-0098-credential-changes-ask-for-the-current-password.md), whose proof it asks for,
  [ADR-0124](./adr-0124-a-session-family-rotates-and-ends-one-at-a-time.md), whose lock each ending takes, and
  [ADR-0130](./adr-0130-a-session-ends-after-14-days-unused-or-30-in-total.md), whose limits and start date the list uses
- **Origin:** the owner approved the operations, and documenting the access-token gap, on 2026-12-24

> **Status note (2026-12-27).** An access token now names its session, in `sid`
> ([ADR-0148](./adr-0148-a-reset-ends-the-lockout-and-sessions-count-apart.md)). It is read for
> counting only: decision 5's wrong passwords are counted per session, and decision 2 still reads the cookie. An
> ended session's access token still lives out its time (decision 7).

---

## Context

Someone who signed in on a lost or shared device could end that session only by changing their password. OWASP ASVS 5.0
asks that users can see their active sessions and, after authenticating again, end any of them (7.5.2).

A session is a token family (ADR-0124), and `refresh_tokens` already holds what a list needs: the family, the user agent,
and the issue dates that give a session's start and last use.

## Decision

1. **`GET /auth/sessions` lists the caller's open sessions,** one per family, in every organization. Open means not ended,
   past neither limit, and signed in to with the current password. Each entry has the family's id, when it started, when it
   was last used, the user agent of that use, and whether it is the caller's own. No token, hash or address is returned.
2. **The caller's own session is the one of the refresh cookie the request carries.** The access token names no session, so
   the list reads the cookie to mark one entry, and marks none without it. The cookie is only looked up: it is not rotated,
   and one already spent still names its session and raises no reuse alarm.
3. **`POST /auth/sessions/{id}/end` ends one,** the caller's own included. An id that is unknown, of a session already
   ended, or another user's answers the same 404.
4. **`POST /auth/sessions/end-others` ends every session but the caller's.** It needs the cookie, as an organization switch
   does: without one of an open session of the caller's it answers 401 and ends nothing, since "the others" would be all.
5. **Both ask for the current password** through `ConfirmCurrentPassword`, so wrong ones are bounded with those of a
   password or email change. A stolen access token alone can sign nobody out.
6. **Each session ends through `revokeFamily`, in a transaction of its own.** One `UPDATE` for all of them misses the token
   a refresh is issuing at that moment. A password change can accept that, because the password version refuses the token
   later (ADR-0109); nothing changes the version here. One transaction for all of them would take a family's lock while
   holding others, which ADR-0124 rules out.
7. **An ended session's access token still lives out `ACCESS_TOKEN_TTL_SEC`,** 15 minutes by default. See below.

## Options considered

- **End the access token too,** with a session id in the token that `authMiddleware` checks. Not taken here. Every other
  ending leaves the same window: a logout, a password change or reset, a session limit (ADR-0097, ADR-0124, ADR-0130), and
  one rule for all is easier to rely on than an exception for this one. It costs a read on every authenticated request, and
  for a password change it needs the frontend first: a request already in flight would be answered 401, fail to refresh
  with the cookie the change has just replaced, and sign the user out. #422 (K4) decides it for every ending at once.
- **`DELETE` on the session, with the password in the body.** Rejected: a body on `DELETE` has no defined meaning, some
  intermediaries drop it, and no `DELETE` in this API takes one.
- **Name the browser here,** from the user agent. Rejected: it needs a parser, a new dependency that goes out of date, and
  how to show a browser is the client's to decide.
- **Page the list.** Rejected: a page's cursor would move whenever a session refreshed. The answer holds the caller's own
  session and the 99 most recently used others, and ending the others ends every one, listed or not.

## Consequences

- For up to 15 minutes after its session ends, a device can still read and change the user's data. It cannot renew itself,
  switch organization, or change the password or the email. A test pins this, so closing it is a visible change.
- `lastUsedAt` moves on a sign-in, a refresh or a switch, not on a call, so it can trail real use by the access token's
  lifetime.
- The user agent is text the client chose, and that of the last refresh: a server that refreshes for a browser must pass the
  browser's on, or the entry names the server.
- A password change shows as a new session that starts then, since it opens a new family (ADR-0097).
- A session in an organization the user has since left is still listed. Its refresh is refused, but it has not ended, and it
  works again if they are let back in.
- Ending many sessions takes a transaction each, one after another. If one fails the request answers 500 with the rest
  still open, and asking again ends them.
- The list reads by the existing `(user_id, revoked_at)` and `family_id` indexes, with no migration: about 0.2 ms for 5
  sessions of 20 tokens, and 6.5 ms for 100 sessions holding 22,680 tokens, cached, in a table of 223,000 rows.

## Enforcement

- `__tests__/integration/api/auth-sessions.test.ts`, on the real database: what is listed and what is left out, each ending
  and its refusals, a session that is refreshing while it is ended, and the access token's window.
- `__tests__/integration/api/auth-credential-changes.test.ts`: the shared count of wrong passwords.
- `__tests__/unit/features/auth/application/Sessions.test.ts`: the order of the checks, and one transaction per session.

## Links

- `src/features/shared/auth/application/queries/ListSessions.ts`
- `src/features/shared/auth/application/use-cases/{EndSession,EndOtherSessions}.ts`
- `src/features/shared/auth/infrastructure/persistence/RefreshTokenRepositorySequelize.ts`
