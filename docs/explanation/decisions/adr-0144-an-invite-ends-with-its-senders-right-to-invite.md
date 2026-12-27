# ADR-0144 — An invite ends with its sender's right to invite

- **Status:** Accepted
- **Date:** 2026-12-26
- **Related:**
  - finding `SEC-20261226-002` of the security audit of 2026-12-26 (Medium), tracked as repository
    security advisory GHSA-jh7x-6vr9-q3qp rather than an issue (`docs/reference/issue-tracker.md`).
  - Extends [ADR-0093](./adr-0093-a-reinvite-replaces-the-pending-invite.md) and
    [ADR-0117](./adr-0117-conditional-link-spends-and-an-invite-budget.md), which decide when an
    invite link stops working.
  - Uses the password version of [ADR-0109](./adr-0109-a-session-carries-its-password-version.md), as
    [ADR-0125](./adr-0125-an-email-change-carries-its-password-version.md) does.
- **Origin:** the owner approved the plan for the advisory on 2026-12-26, and chose that a password change
  or reset ends the sender's invites, and that listing and cancelling invites is a task of its own.

> **Status note (2026-12-27).** An owner or admin can now list and cancel the invites that wait
> ([ADR-0152](./adr-0152-who-may-invite-sees-and-cancels-what-waits.md), #514). Decision 2's rule is
> `OrganizationInvite.senderMayStillInvite`, which the list uses too.

---

## Context

An invite lives for `INVITE_TOKEN_TTL_DAYS`, 7 by default. In that time its sender may leave the
organization, get another role, or change their password. An invite did not record who sent it, so none of
that had an effect on it.

## Decision

**An invite works only while its sender could still send it.**

1. **An invite records its sender and the password version of their session**
   (`invited_by_user_id`, `inviter_password_version`). The version is the access token's `pv`, never the
   user's current one.
2. **Accepting checks the sender,** in the transaction that spends the invite and after the spend. The
   sender exists, is at that password version, and holds a role here that may invite. Otherwise the answer
   is the generic 400, and everything rolls back.
3. **A removal deletes the invites the person sent, and the one that waits for their own address,** whoever
   sent it. A change to a role that may not invite deletes the invites they sent. Both do it in their own
   transaction, before they write the membership.
4. **Sending refuses a session older than the sender's password** with a 401, as an organization switch does
   (ADR-0109).
5. **Who may invite is one function,** `canInvite`, for sending, accepting and a change of role.

Decision 2 is the guarantee. Decision 3 leaves nothing behind that could work again if the person got their
role back, and covers the invite to their own address, which another sender may have sent.

The removal and the accept both take the invite's row lock first, so they go one after the other and cannot
deadlock. If the removal is first, the accept finds no invite. If the accept is first, the sender could still
invite when it was accepted.

## Options considered

- **Only delete the invites, at a removal, a demotion and a password change.** Rejected: an invite being saved
  at that moment is not seen, and each new path that ends a right would have to remember it.
- **Only check when accepting.** Rejected: an invite would work again once its sender got the role back, and
  the one to the removed person's own address would stay.
- **Keep invites through a password change.** Rejected by the owner: a password change ends what the earlier
  password opened, as it does for sessions and a pending email change.
- **Delete the invites that wait when the migration runs.** Rejected: they cannot be accepted anyway, and a
  migration that deletes rows cannot be undone.

## Consequences

- An owner or admin who changes or resets their password sends their waiting invites again. The API document
  says so.
- An invite from before the migration, or sent through an instance on the old code during a deploy, has no
  sender and cannot be accepted. Inviting the address again replaces it.
- An invite refused for its sender is left as it was, unspent, until it expires or is replaced. The invitee
  sees the same answer as for an expired one.
- An email job that runs after its sender's password changed still sends a link, which is then refused.
- An accept reads two more rows, and sending one more.
- An owner still cannot list or cancel the invites that wait.

## Enforcement

- `__tests__/integration/api/invite-sender-rights.test.ts`, on the real database: each decision, a removal
  that an accept waits for, and an invite saved just after its sender was removed.
- `__tests__/integration/migrations/invites-record-their-sender.test.ts`.
- Unit tests of the four use cases.
- The compiler asks for the sender and the version when an invite is saved.
