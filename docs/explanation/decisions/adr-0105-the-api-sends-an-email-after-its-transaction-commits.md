# ADR-0105 — The API sends an email after its transaction commits

- **Status:** Accepted
- **Date:** 2026-12-02
- **Related:** issue #310 (finding X62, graded open-progressed at P3 by the dated run of
  2026-11-29; `audit-2026-11-29.md` § 4.1). Amends, for the API process only,
  [ADR-0070](./adr-0070-the-invite-email-is-a-queued-job.md) decision 3 (the invite and its send
  share one transaction with the queue off) and
  [ADR-0080](./adr-0080-the-queue-fails-over-to-the-process.md) decision 3 (a fallback runs the job's
  `executeInTransaction`). Keeps [ADR-0067](./adr-0067-the-verification-email-is-a-queued-job.md),
  [ADR-0077](./adr-0077-a-queued-job-holds-one-connection.md) and
  [ADR-0100](./adr-0100-the-worker-runs-no-more-jobs-than-its-pool-holds.md) for the worker
- **Origin:** the owner chose to send after the commit, and to release a fallback's record when
  its send fails, on 2026-12-02, in the plan for #310; and, when a test showed that committing
  first would lose a pending invite on a failed re-invite, to send the queue-off invite before
  its write

> **Status note (2026-12-07).** [ADR-0108](./adr-0108-a-job-commits-its-record-as-pending-then-sends.md) (#310, #378) extends this decision to the worker, so no
> process sends inside a transaction, and closes the loss in Consequences: a job's record is
> pending until its send has gone out, and a copy that finds it pending is retried, not acked.
>
> **Status note (2026-12-23).** The exception in decision 3 is gone (#376, Z60): the invite's fallback
> releases its record like every other, since it no longer deletes the invite
> ([ADR-0070](./adr-0070-the-invite-email-is-a-queued-job.md), note of the same day).
> `releaseOnFailure` is removed.
>
> **Status note (2026-12-24).** Decision 4 is reversed by
> [ADR-0134](./adr-0134-an-invite-is-saved-before-it-is-sent.md) (#392, Q63): a queue-off invite is
> saved, then sent, like every other email here. Sending first left a link delivered after the send's bound,
> or during a shutdown, dead for good. The consequence about an invite whose save fails after its send is gone
> with it. The other decisions stand.

---

## Context

ADR-0100 bounded the worker: it runs no more jobs than its pool holds, so a job never waits on the
pool's acquire timeout. It left the API process out, since a request holds at most one connection.
The dated run of 2026-11-29 found that one connection was the problem. In seven places the API sent
an email while its transaction was open:

- with the queue off, the shipped default: the invite (save and send in one transaction) and the
  email-change confirmation;
- after a failed publish, all five fallbacks (verification, reset, invite, email change, account
  notice), which ran the job's `executeInTransaction` inside `runOnce`.

Each such request held a pooled connection for as long as the provider took, up to the 10 s send
bound. Enough of them at once took the whole pool. The run reproduced it with twenty invites at once
on `DB_POOL_MAX=2` and a 9 s sender: four 500s on `SequelizeConnectionAcquireTimeoutError` with the
queue off, six with the broker stopped, and an unrelated profile read took up to 71 s.

The worker sends inside the transaction on purpose: a failed send rolls back the dedup record and
the job is retried, so the email is never lost. The API has no retry. With the queue off, a failed
send is logged, or fails the invite request; on a fallback, the only other sender is the worker,
when the failed publish had in fact reached the broker.

## Decision

1. **The API commits, then sends.** Each email use case splits its job into
   `prepareInTransaction`, the reads and the token write through `tx`, returning the message or
   null, and the send. The worker's `executeInTransaction` is the two together, inside the
   transaction, as before. The API commits `prepareInTransaction`, then sends holding no
   connection.
2. **A fallback goes through `runOnceThenSend`** (`src/shared/application/messaging/`). It runs
   `prepareInTransaction` inside `runOnce`, under the key the worker would use, so the dedup record
   and the token commit together; then it sends. Whichever of it and the worker runs second still
   sends nothing (ADR-0080).
3. **A fallback whose send fails releases its record** (`MessageIdempotencyPort.release`, which
   deletes that key's row), then rethrows. A copy of the job that reaches the worker after the
   release is run, and sent, instead of being read as a duplicate. A release that fails is logged
   by key, and one that deletes nothing is logged as a warning. The invite's fallback keeps its
   record (`releaseOnFailure: false`): it deletes the invite after a failed send, so a copy would
   find nothing to send, and a copy run between a release and that delete would email a link the
   delete kills.
4. **An invite with the queue off is sent, then saved.** The token is minted in the request, the
   email sent holding no connection, and only then are the pending invite replaced and the new one
   saved, in one transaction. A failed send writes nothing, so a pending invite it would replace
   keeps working, link and all, as ADR-0070 decision 3 promised (#249). Committing first, then
   sending, was the other order: it deletes the earlier invite before a send that may fail.
5. Only a queue handler, named in a list, calls `runOnce` directly, and only `runOnceThenSend`
   calls `release`; `architecture.test.ts` fails on any other file that names either.

## Options considered

- **Job slots in the API**, a gate smaller than the pool for in-process sends, as the worker has.
  Unrelated requests would find a connection, but every send would still hold one, and its row
  locks, and invites would queue behind a slow provider with a wait limit of their own. It bounds
  the hold instead of removing it.
- **Never release** a fallback's record after a failed send. Simpler by one port method, but every
  copy of such a job, whenever it reached the worker, would be read as done and its email lost.
- **Send inside the transaction on the fallbacks only**, fixing the queue-off paths alone. ADR-0080's
  guarantee would hold whole, but a broker outage, where the fallbacks run, would still hold a
  connection per send: the run's broker-stopped reproduction answered six 500s.
- **Send after the commit in the worker too, with a claim** (ADR-0100's rejected option). It
  changes the worker's delivery, adds claim states and a migration, and the worker is already
  bounded.

## Consequences

- No API request holds a connection while it waits on the email provider. A slow provider costs
  that request's latency, not the pool.
- With the queue off, a failed email-change send leaves its token written, as the verification
  and reset paths already did; the next request replaces it.
- With the queue off, an invite whose save fails after its send has emailed a link that never
  works: the database failed, or two invites to one address raced and this one lost at the unique
  index (409). Both racing requests now send. The inviter's retry sends a link that works.
- **The fallback can now lose an email the old one could not.** Its dedup record is committed for
  the whole send, up to the 10 s bound. A copy of the job that reaches the worker in that window
  reads a duplicate and is acked; if the send then fails, the release comes too late, and the email
  is lost. Before, the worker's insert waited on the fallback's uncommitted row and ran after its
  rollback, so ADR-0080's guarantee held whole. It now holds for a copy that reaches the worker
  before the fallback commits (the fallback reads the duplicate and sends nothing) or after its
  release, the case of a worker that is down or behind. The loss needs all three: a publish
  reported failed that did reach the broker, a worker that takes the copy during the send, and a
  failed send. In a broker outage, where most fallbacks run, there is no copy. The owner accepted
  the window on 2026-12-02 in the review of #310; closing it is a change to the worker (an email
  handler that retries a duplicate younger than the send bound instead of acking it), filed as its
  own issue.
- The invite fallback, after a failed publish, saved its invite before the publish, so a failed
  send still deletes it, outside any transaction (Z60 of 2026-11-29, #376).
- `MessageIdempotencyPort` has a second method; a new fake implements it.

## Links

- `src/shared/application/messaging/run-once-then-send.ts`
- `src/shared/application/ports/MessageIdempotencyPort.ts`,
  `src/shared/infrastructure/queue/SequelizeMessageIdempotency.ts` (`release`)
- `src/features/shared/auth/application/use-cases/{InviteUserToOrganization,RequestEmailChange,RequestPasswordReset,RequestEmailVerification,SendAccountNotice}.ts`;
  `src/features/shared/auth/feature.ts`
- `__tests__/unit/shared/queue/run-once-then-send.test.ts`
- `__tests__/integration/features/auth/api-sends-after-commit.integration.test.ts`,
  `fallback-sends-once.integration.test.ts`; `__tests__/integration/queue/message-idempotency.integration.test.ts`
- `__tests__/unit/architecture.test.ts` › "names runOnce only in a queue handler, runOnceThenSend
  and the port", "releases a processed message only from runOnceThenSend"
