# ADR-0119 — A job frees its worker slot when its transaction settles

- **Status:** Accepted
- **Date:** 2026-12-17
- **Related:**
  - issue #310 (finding X62, open-progressed at P3 on the worker by the dated run of 2026-12-16,
    `audit-2026-12-16.md` § 4.1, its residue filed as K60; kit `saas-reaudit-2026-12-16` D-05).
  - Amends [ADR-0100](./adr-0100-the-worker-runs-no-more-jobs-than-its-pool-holds.md): its
    decisions 2 and 3.
  - Builds on [ADR-0108](./adr-0108-a-job-commits-its-record-as-pending-then-sends.md): a job's
    send holds no connection.
- **Origin:** the owner chose, in the plan for #310 on 2026-12-17, to free the slot at the commit
  and to lift the prefetch cap with it.

> **Status note (2026-12-25).** "A slow provider holds back no other job", under Consequences, is true of other queues only
> (#438, J68 of the dated run of 2026-12-19). The prefetch counts a queue's jobs in flight, sends included (decision 3), so
> with `RABBITMQ_PREFETCH` sends open, 10 by default, the next job of that same queue waits for one to end, 10 s at most.
> `slots-free-at-commit.integration.test.ts` holds both halves.

> **Status note (2026-12-27).** Extended by
> [ADR-0153](./adr-0153-bulk-jobs-leave-slots-for-the-emails.md) (#242): a slot is still freed as decided
> here, and bulk jobs no longer take all of them.

---

## Context

ADR-0100 gave the worker one set of `JobSlots`, sized from `DB_POOL_MAX`, so its jobs never asked
the pool for more connections than it holds. A job held its slot until its handler settled. When
it was written, a job sent its email inside its transaction, so holding the slot for the send was
holding the connection the slot stood for.

ADR-0108 moved the send out of the transaction: a job commits its writes and its record, then sends
holding no connection. The slot was still held through the send. The dated run of 2026-12-16
reproduced the cost (K60): with `DB_POOL_MAX=2`, two reset sends held 9 s, a dummy-log job, which
sends nothing, started 9.1 to 9.2 s after it was queued, against 0.2 s with no send in flight. Its
claim for X62 names "jobs that need none", so X62 stayed open-progressed at P3.

## Decision

1. **A job frees its slot once its transaction settles,** committed or rolled back.
   `MessageContext.afterTransaction` (`MessageHandlerPort.ts`) is the job's signal; the consumer
   passes its slot's release there. `runOnceThenSend` calls it in a `finally` straight after
   `idempotency.runOnce`, before any send, on every outcome and on a throw. `JobSlots` frees a
   slot once however often it is called, and the consumer still releases when the handler settles,
   so a handler that never calls it (the dummy-log job, a parse failure) holds its slot as before.
2. **A worker's email handler passes its whole context:** `runQueuedSend(idempotency, messageId,
context, prepare, send)` builds the key from `context.queue` and forwards `afterTransaction`, so
   a handler cannot name its queue and leave its slot held.
3. **Each consumer prefetches `RABBITMQ_PREFETCH`,** no longer `min(RABBITMQ_PREFETCH,
DB_POOL_MAX)`. ADR-0100 capped it because a message past the slots waited out a whole send,
   unacked, where another worker could not take it; it now waits for a transaction. `DB_POOL_MAX`
   bounds the worker's job transactions; `RABBITMQ_PREFETCH` bounds a queue's jobs in flight, sends
   included.

ADR-0100's decisions 1, 4 and 5 stand: one set of slots per worker, a waiting message never started
once it cannot be settled, and delivery unchanged.

## Options considered

- **Size the slots apart from the pool,** with a setting of their own. Rejected: a slow send still
  holds a slot, so it moves the threshold, and it adds a variable whose safe value depends on
  `DB_POOL_MAX` anyway.
- **Take a slot again for the record's `complete` after the send.** Rejected: `complete` is one
  statement, and waiting behind other jobs' transactions for it would delay the ack for nothing.
- **Keep the prefetch cap.** Jobs that send nothing would stop waiting either way, but a queue
  would still have at most `DB_POOL_MAX` sends in flight, tying email throughput to the pool with
  no reason left. The owner chose to lift it.

## Consequences

- **A slow provider holds back no other job.** A job that sends nothing gets a slot as soon as the
  jobs ahead of it commit, whatever their sends are doing.
- **The slots bound transactions, not jobs in flight.** At the defaults a worker runs at most 5 job
  transactions and up to 6 × 10 sends at once; each send is still bounded at 10 s
  (`EMAIL_SEND_TIMEOUT_MS`). A provider that limits concurrent sends is matched by lowering
  `RABBITMQ_PREFETCH`, not `DB_POOL_MAX`.
- **The pool can be asked for more than the slots.** A sent job's `complete`, or a failed send's
  `release`, takes a connection for one statement outside any slot. When many sends end together,
  a slot holder's transaction can queue on the pool behind those statements, which ADR-0100's
  slots had ruled out. Every holder now keeps its connection for a transaction or a single
  statement, never for a send, so such a wait is bounded by database work, not by the provider: on
  a healthy database, milliseconds against the 60 s acquire timeout. ADR-0100's "no job can wait on
  the acquire timeout" now rests on that bound, not on the slots alone.
- **More messages wait unacked for a slot** (up to `RABBITMQ_PREFETCH` per queue), each for the
  transactions ahead of it, far under RabbitMQ's 30-minute delivery timeout. At shutdown they are
  returned unstarted, as before.
- `RABBITMQ_PREFETCH` above `DB_POOL_MAX` now has an effect on the worker. One worker can hold up
  to `RABBITMQ_PREFETCH` unacked messages per queue, some only waiting for a slot, while a second
  worker has none to take; ADR-0100 named that cost as its reason to cap. It is accepted: a waiting
  message waits for transactions, not for sends.
- A dated run must still confirm X62 closed (kit `saas-reaudit-2026-12-16` D-01 item 4): #310 stays
  open.

## Enforcement

- `__tests__/integration/queue/slots-free-at-commit.integration.test.ts`: K60's case against a
  broker and the database. With two slots and two reset sends held, a job that sends nothing runs
  and is acked while both are held, and the pool lends no connection then; the control, without the
  release at commit, shows it waiting.
- `__tests__/unit/shared/queue/run-once-then-send.test.ts`: `afterTransaction` runs once, after the
  commit and before the send, on every outcome and on a throw.
- `__tests__/unit/shared/infrastructure/queue/RabbitMQConsumer.test.ts`: a job that calls it lets
  another consumer's job run; it frees one slot however often it is called; the prefetch is
  `RABBITMQ_PREFETCH` whatever the slots.
- `__tests__/integration/features/auth/email-jobs-within-the-pool.integration.test.ts`: gated to
  the pool, the sends overlap past the slots and each job sends once.

## Links

- `src/shared/application/ports/MessageHandlerPort.ts`;
  `src/shared/application/messaging/run-once-then-send.ts`
- `src/shared/infrastructure/queue/RabbitMQConsumer.ts`, `JobSlots.ts`; `src/worker.ts`
- `src/features/shared/auth/application/use-cases/Send*Handler.ts`
