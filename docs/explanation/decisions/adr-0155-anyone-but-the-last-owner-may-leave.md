# ADR-0155 — Anyone but the last owner may leave an organization, and their session goes on elsewhere

- **Status:** Accepted
- **Date:** 2026-12-28
- **Related:** builds on [ADR-0154](./adr-0154-an-organization-may-have-several-owners.md), which named this as a task of its own,
  on [ADR-0120](./adr-0120-an-organization-switch-rotates-the-callers-session.md) for how a session moves, and keeps the lock
  order of [ADR-0124](./adr-0124-a-session-family-rotates-and-ends-one-at-a-time.md)
- **Origin:** issue #540; the owner chose to keep the person signed in, and to ask for no password, on 2026-12-28

---

## Context

Only an owner could end a membership, and nobody could end their own. Someone who wanted to leave had to ask an owner and wait.
Since ADR-0154 that includes a former owner, who after a handover depends on the new one to be let go.

A removal signs the person out: every request is scoped to an organization, and their session names one they no longer belong to.
That is right for someone who is removed. For someone who presses "Leave", it would look like being thrown out of the app.

## Decision

1. **`POST /auth/leave-org` ends the caller's own membership, whatever their role.** The last owner is refused with a 400 that says
   to make someone else an owner first.
2. **Their session goes on.** It moves to the organization a sign-in would open, the one they have been in the longest, or to a new,
   empty one of their own when this was their only one, as after a removal. The answer is a switch's: an access token, and the
   rotated refresh cookie.
3. **It needs the refresh cookie as well as the access token, and no password.** A leaked access token alone ends no membership, as
   it switches nothing (ADR-0120). The access token's password version is compared too (ADR-0109).
4. **The body names the organization, and it must be the one the access token is scoped to,** or the answer is 403. Browser tabs share
   a session: a page opened before a switch still shows the other organization, and its button must not leave this one.
5. **The membership ends inside the rotation of the session, in one transaction.** `RotateRefreshToken` takes a step, `moveOut`, which
   it runs once it has accepted the token, and which says where the session goes. So a session that ended refuses before anyone
   leaves, and a refused leave rotates nothing.
6. **A removal and a leave end a membership through one function,** `endMembership`: the invites, the lock on the person's row, the
   deletion, and the new organization.
7. **Nobody is told by email.** Our emails name neither a person nor an organization, so this one could not say who left what.

## Options considered

- **Sign the person out, as a removal does.** Rejected by the owner: less to build, and worse to use.
- **Ask for the current password.** Rejected by the owner: it concerns only the person themselves, and the cookie already proves the
  session.
- **Let `DELETE /memberships/{id}` end one's own.** Rejected: a browser sends the refresh cookie to `/api/v1/auth` alone (ADR-0096),
  so the session could not move with it.
- **Switch first, then leave the other organization.** Rejected: two requests that can stop half way, and nowhere to switch to for
  someone in their only one.
- **Let any refresh fall back to another organization when the membership is gone.** Rejected: a client repeats the request that
  failed after it refreshes, and would then write one organization's data into another.
- **Let the last owner leave, and close the organization.** Rejected here: it would need a rule for its data and its members.

## Consequences

- An owner who is alone in an organization cannot leave it, nor close it.
- The person's other sessions in that organization end as after a removal: each answers 401, and they sign in again.
- What they recorded there stays with the organization. A client says so before it asks.
- Someone who leaves by mistake needs a new invite.
- A session's lock is now held while a leave waits for the owners' rows. No path that holds those, or the person's row, asks for a
  session's lock, so no cycle is added.
- It shares `RATE_LIMIT_SWITCH_ORG_MAX` with the switch: both mint an access token for another organization.

## Enforcement

- `__tests__/integration/api/organization-leave.test.ts`, on the real database: each role, where the session goes, what is refused
  with nothing changed, and a leave that meets another leave, a removal and a password change.
- Unit tests of `LeaveOrganization`, `RotateRefreshToken`, `RemoveMembership` and the handler.
- The `roles` and `tenants` security probes call the route.
