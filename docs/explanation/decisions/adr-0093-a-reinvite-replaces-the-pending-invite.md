# ADR-0093 — A re-invite replaces the pending invite

- **Status:** Accepted
- **Date:** 2026-11-10
- **Related:** issue #249 (register row B-71); [ADR-0070](./adr-0070-the-invite-email-is-a-queued-job.md),
  the queued invite email, whose kit `durable-invite-email` D-04 accepted the gap this closes; kit
  `pending-invite-uniqueness` D-01, the unique index on pending invites; the frontend's O-14
- **Origin:** issue #249; the remedy chosen by the frontend's owner on 2026-10-23 (Notion "FE and
  BE messages", Part 2, "The invite email is queued…")
- **Extended:** 2026-12-15, by [ADR-0117](./adr-0117-conditional-link-spends-and-an-invite-budget.md)
  (#373 Z2). The replacement also wins against an accept already in flight: the accept spends the
  invite in one conditional update, in the transaction that creates the membership, so an accept
  whose invite the re-invite deleted answers 400 and creates nothing.
- **Extended:** 2026-12-26, by [ADR-0144](./adr-0144-an-invite-ends-with-its-senders-right-to-invite.md).
  An invite also ends when its sender may no longer invite.

> **Status note (2026-12-24).** "With the queue off" is reversed by
> [ADR-0134](./adr-0134-an-invite-is-saved-before-it-is-sent.md) (#392): the replacement commits, then the
> email is sent, as with the queue on. A failed send answers 500 and leaves the new invite, and the earlier
> link is refused. Since #376 the last-but-one consequence no longer holds either: the new invite is
> kept when the publish and the send both fail.

---

## Context

`POST /organizations/{id}/invites` answered 409 when the address already had a pending invite.
With the queue on, an invite whose email job parked, or was never published, left a pending invite
nobody received, and the address could not be invited again until it expired, 7 days later. An
email that was sent but lost hit the same 409 with the queue on or off. Kit `durable-invite-email`
accepted that until the frontend chose a remedy (D-04). The frontend chose this one over a resend
endpoint, which would keep the 409 and need a list of pending invites and a screen for it.

## Decision

- **Inviting an address with a pending invite replaces it.** The use case deletes every unaccepted
  invite for the address, expired or not and in any case (as the unique index matches), and saves
  the new one, in one transaction. The new invite has a new token and expiry, the email is sent
  again, the earlier link no longer accepts, and the newer role applies. The answer is 201.
- **With the queue off,** the send joins that transaction. A failed send rolls the replacement
  back, so the earlier invite and its link stay as they were, and the request answers 500.
- **With the queue on,** the replacement commits before the job is published. A job still queued
  or parked for the earlier invite finds no invite and sends nothing.
- **409 remains only for a race.** Two invites for one address at once leave one invite: the second
  loses at the unique index (409) if the first has not committed, or replaces it if it has.
- The OpenAPI description of the route says so. Its status codes and bodies do not change.

## Options considered

- **A resend endpoint for one pending invite:** keeps the 409, and needs a way to list pending
  invites that the API does not have. The frontend set it aside.
- **Update the pending invite in place, keeping its id:** a queued job for that id would then send
  the earlier request's email with the newer role. Deleting it makes the earlier job a no-op.

## Consequences

- An inviter can always send an invite again; a lost or parked email no longer blocks the address
  for 7 days.
- An invitee holding an earlier link finds it refused once a newer invite is sent.
- With the queue on, if the publish and the fallback send both fail, the new invite is deleted and
  the earlier one is already gone; the retry answers 201.
- The frontend changes its copy to "Invitation sent. If it doesn't arrive, send it again." and
  re-syncs the spec for the new description.
