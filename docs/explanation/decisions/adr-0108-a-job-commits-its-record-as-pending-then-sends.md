# ADR-0108 — A job commits its record as pending, then sends, and marks it complete

- **Status:** Accepted
- **Date:** 2026-12-07
- **Related:**
  - issue #310 (finding X62, open-progressed at P3 on the worker by the dated run of 2026-12-04,
    `audit-2026-12-04.md` § 4.1 and § 9 item 1);
  - issue #378 (a fallback's email lost to a copy the worker takes during the send).
  - Amends [ADR-0007](./adr-0007-processed-messages-table-for-idempotency.md): a record can be
    pending.
  - Amends [ADR-0077](./adr-0077-a-queued-job-holds-one-connection.md): a worker job no longer
    sends inside its transaction.
  - Amends [ADR-0105](./adr-0105-the-api-sends-an-email-after-its-transaction-commits.md): its
    Consequences' loss is closed, and the worker sends as the API does.
  - Keeps [ADR-0080](./adr-0080-the-queue-fails-over-to-the-process.md) whole.
- **Origin:** the owner chose, in the plan for #310 on 2026-12-04, a pending marker over a rule on
  the record's age alone, so that a worker crash between the commit and the send loses no email.

> **Status note (2026-12-25).** "No email is lost" in Consequences holds for a job the broker has. It has
> one exception and one manual case (#425, K65):
>
> - **An email with no copy on the broker is lost when its one send fails:** the queue is off, or the
>   publish never reached the broker, and the API sends it itself. The API does not retry; that is accepted
>   ([`known-gaps.md`](../../reference/known-gaps.md)). A send made after the response is reported to Sentry
>   now, not only logged. The invite's request fails, and the email change's confirmation is logged: whoever
>   asked can ask again.
> - **A retry the broker refuses parks the job,** which is reported (`retry-publish-failed`). The email goes
>   out once a person moves the job back from the parking queue.

> **Status note (2026-12-23).** The invite fallback's `releaseOnFailure: false`, in Consequences, is
> removed (#376, Z60). Its failed send releases the record, so a worker copy runs at once and sends
> a link that works; before, the record stayed pending for good when no copy came.

---

## Context

ADR-0105 moved the API's sends out of its transactions. The worker kept sending inside its own: a
job's writes, its dedup record and its send shared one transaction (ADR-0077), so a failed send
rolled all three back and the consumer retried. The dated run of 2026-12-04 found what that costs.

- **The rows wait on the send.** With a reset link live, a reset job sending for 9 s held a
  password change for that user to 8.9 s, and a refresh behind it to 8.6 s, against 0.2 s with no
  job in flight. The job's token writes lock rows the password change also writes.
- **#378: the API's fallback could lose an email.** It commits its record, then sends. A copy of
  the job the worker took during that send read the committed record as a duplicate and was acked.
  If the send then failed, the release came too late.

Committing before the send, as ADR-0105 does, removes the wait. It also adds a loss: a worker that
dies between the commit and the end of its send leaves a record that reads "done". Its message is
redelivered and acked as a duplicate. Inside one transaction the crash rolled the record back, and
the redelivery sent.

## Decision

1. **No process sends inside a transaction.** Every email job, in the worker and in the API's
   fallback, goes through `runOnceThenSend`:
   1. its writes and its record commit, the record **pending** (`completed_at` null);
   2. it sends, holding no connection;
   3. it marks the record **complete**.

   A failed send releases the record and rethrows, so the worker's retry runs the job again (the
   API's fallback logs it). A job that owes no email marks its record complete at once.

2. **A copy that finds a record reads its state** (`SequelizeMessageIdempotency.runOnce` with
   `pending`):
   - **complete:** a duplicate, and the consumer acks it;
   - **pending, younger than the bound:** in flight. A worker handler throws `SendInFlightError`,
     and the consumer retries it through the per-delay retry queues (ADR-0073) without spending its
     retry budget (`decideOnFailure`). The API's fallback logs and leaves the send to the worker's
     copy;
   - **pending, older than the bound:** its sender is taken for dead. The record is deleted by a
     conditional delete (`completed_at IS NULL AND processed_at` older than the bound), and the job
     runs again. Of two copies that race, one deletes and runs; the other reads the new record as in
     flight.
3. **The bound** is `EMAIL_JOB_STALE_AFTER_MS`: the send timeout, `EMAIL_SEND_TIMEOUT_MS` (10 s),
   plus 30 s. The auth feature hands it to the adapter it builds; the adapter compares on the
   database's clock. A pending claim is dated by its commit (`clock_timestamp()` as the job's last
   write), not by the start of its transaction, so a job whose writes waited on a lock does not
   commit a claim already past the bound.
4. **The table.** `processed_messages.completed_at`, nullable, defaults to `NOW()`, so an insert
   that names no state is complete: the dummy-logs job and a rolled-back release write complete
   records as before. Existing rows are not rewritten: PostgreSQL stores the stable default for
   them without touching the table, and each reads complete. A backfill would rewrite a table
   nothing prunes under the lock `addColumn` holds.

## Options considered

- **A rule on the record's age alone** (#378's proposed direction): a copy that finds a record
  younger than the bound retries, an older one is acked. No migration. Rejected by the owner: a
  crash between the commit and the send loses that email, and an account notice such as "your
  password changed" cannot be asked for again.
- **Keep sending inside the worker's transaction** and narrow its locks instead. Rejected: every
  job's writes would still wait on its send, and the next job that locks a row would reopen X62.
- **A lease with a heartbeat** (the sender extends its claim while it sends). Rejected: a send is
  bounded at 10 s, so a fixed bound covers it with fewer moving parts.
- **Re-sending a stale pending job's original message.** Not possible: a message carries ids, and
  the token in the link is stored only as a hash. The job runs again and mints a fresh link,
  invalidating the one a dead sender may have sent.

## Consequences

- **A job holds no row while it waits on the provider,** in either process. A slow provider costs
  that job's latency, not the user's other requests.
- **No email is lost to a copy, a crash or a failed send.** A failed send is retried; a copy during
  a send is retried until the send settles; a dead sender's job runs again once the bound passes.
  Waiting on a send in flight spends no retry budget, so a copy redelivered late in its retries
  after a crash still outlasts the bound. The wait is bounded: past the bound the copy takes the
  job over. A failed send whose release also fails leaves its record pending, and a later copy runs
  it once the bound passes.
- **A second email is possible, rarely:** a sender stalled past the bound while its send still goes
  out; a send that succeeded whose `complete` then failed, or whose worker was killed before
  `complete`, and whose copy later arrives. `complete` and `release` name the key, not the run, so a
  stalled sender's late `complete` or `release` acts on the record of the copy that took its job
  over; that too can only add a send, never lose one, since that copy retries if its own send
  fails. The
  second email carries a fresh link, and the first link no longer works. At-least-once was already
  the queue's direction (ADR-0007).
- **A failed send leaves its writes committed:** the token it minted stays stored, unsent. The
  retry mints another and invalidates it, as the API's fallback already did (ADR-0105).
- **A copy in flight is retried at its retry count's delay, uncounted:** at a 2 s base a copy on its
  first delivery is tried about twenty times, each logged as a scheduled retry, before a dead
  sender's bound passes. That is the price of never parking it.
- **The invite fallback** keeps `releaseOnFailure: false`: it deletes its invite after a failed send,
  so its record stays pending; a worker copy runs once the bound passes and finds no invite.
- **`MessageIdempotencyPort` has a third method,** `complete`, and `runOnce` an option; a fake
  implements both. The bound belongs to the adapter the auth feature builds; a pending run on an
  adapter built without one is refused at run time, not by the compiler.

## Enforcement

- `__tests__/integration/queue/worker-sends-after-commit.integration.test.ts`: a password change
  does not wait on a reset job's send; a dead sender's job runs again; a copy in flight is retried.
- `__tests__/integration/queue/message-idempotency.integration.test.ts`: the record's three states,
  the conditional reclaim, and two racing reclaimers.
- `__tests__/unit/shared/queue/retryPolicy.test.ts`: a copy in flight is retried uncounted, even with
  its budget spent.
- `__tests__/integration/features/auth/fallback-sends-once.integration.test.ts`: #378's case is
  sent.
- `__tests__/unit/architecture.test.ts`: only `runOnceThenSend` calls `complete` and `release`, and
  no email handler calls `runOnce` itself.

## Links

- `src/shared/application/messaging/run-once-then-send.ts`;
  `src/shared/application/errors/SendInFlightError.ts`
- `src/shared/application/ports/MessageIdempotencyPort.ts`,
  `src/shared/infrastructure/queue/SequelizeMessageIdempotency.ts`
- `src/migrations/20261207000001-processed-messages-completed-at.cjs`
- `src/features/shared/auth/application/use-cases/Send*Handler.ts`; `src/features/shared/auth/feature.ts`
