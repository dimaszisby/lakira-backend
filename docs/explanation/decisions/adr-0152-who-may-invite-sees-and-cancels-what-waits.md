# ADR-0152 — Whoever may invite sees the invites that wait, and may cancel any of them

- **Status:** Accepted
- **Date:** 2026-12-27
- **Related:** builds on [ADR-0144](./adr-0144-an-invite-ends-with-its-senders-right-to-invite.md), whose consequences
  left this open, and [ADR-0093](./adr-0093-a-reinvite-replaces-the-pending-invite.md)
- **Origin:** issue #514; the plan was approved by the owner on 2026-12-27

---

## Context

An owner or admin could send an invite, but not see which ones waited or take one back. An invite sent to a wrong address
worked until it expired, 7 days later by default.

An invite can also stop working while its row stays: when its sender changes or resets their password (ADR-0144). So "not
accepted and not expired" is not the same as "can still be accepted".

## Decision

1. **`GET /organizations/{id}/invites` lists the invites that can still be accepted.** One whose sender lost the right to
   invite is left out. `OrganizationInvite.senderMayStillInvite` is the one rule, for this list and for accepting.
2. **`DELETE /invites/{id}` cancels one, by deleting its row.** A removal of its sender already ends an invite that way. An
   accept and a cancel at the same moment both take the row's lock, and the second finds nothing to do.
3. **Both are for whoever `canInvite` allows, and an admin may cancel an invite an owner sent.**
4. **Another organization's invite, an accepted one and an unknown one get the same 404.** The list answers 403 for an
   organization the access token is not scoped to, as the members list does.
5. **The list never returns the token or its hash,** and the invited person is not told of a cancel.

## Options considered

- **List every unaccepted invite, with a mark on those that ended.** Not now: a sender would see why an invite is gone, but
  each client would have to know the mark or show a dead invite as waiting. A field can be added later without breaking one.
- **Let an admin cancel only the invites they sent.** Rejected: an admin can already replace an owner's invite by inviting the
  address again, so the limit would protect nothing.
- **Keep a cancelled invite, with who cancelled it and when.** Rejected: nothing reads it, and it would keep the address of a
  person who never joined.
- **`DELETE /organizations/{id}/invites/{inviteId}`.** Rejected: a membership is removed at `DELETE /memberships/{id}`, and the
  organization comes from the access token in both.

## Consequences

- After a password change, the sender's invites leave the list. They invite again, as ADR-0144 says.
- A page can hold fewer invites than its limit and still be followed by another, as on the members list.
- There is no record that an invite was cancelled.
- The contract run cancels invites from a seeded pool, as it does memberships.

## Enforcement

- `__tests__/integration/api/organization-invites-list-and-cancel.test.ts`, on the real database: who may list and cancel, what
  is left out, the pages, and an accept and a cancel in both orders.
- `InviteEmailQueue.integration.test.ts`: a cancelled invite's queued email is not sent.
- Unit tests of `ListWaitingInvites` and `CancelInvite`.
