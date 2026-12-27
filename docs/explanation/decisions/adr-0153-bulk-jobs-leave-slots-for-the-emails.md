# ADR-0153 — Bulk jobs leave some of the worker's slots for the emails

- **Status:** Accepted
- **Date:** 2026-12-27
- **Related:** amends [ADR-0100](./adr-0100-the-worker-runs-no-more-jobs-than-its-pool-holds.md) (its decision 2, a waiting job
  runs in arrival order) and builds on [ADR-0119](./adr-0119-a-job-frees-its-slot-when-its-transaction-settles.md)
- **Origin:** issue #242 (finding N6 of the audit of 2026-06-05); the plan was approved by the owner on 2026-12-27

---

## Context

The worker runs at most `DB_POOL_MAX` job transactions at once, 5 by default, and every queue shares those slots (ADR-0100).
One organization that queued many bulk jobs took all five, and everyone's emails waited for them.

Measured on 2026-12-27 with the test-data job, 1,000 rows each, and password-reset emails, from the publish to the send:

| Situation                      | Typical wait | Longest |
| ------------------------------ | ------------ | ------- |
| No bulk jobs                   | 0.02 s       | 0.03 s  |
| 80 bulk jobs queued, as it was | 11 s         | 14 s    |

The wait grows with the length of the bulk job. N6 said the emails wait in the same queue as the bulk jobs. They don't: each
kind of job has its own queue. What they share is the slots.

## Decision

1. **Bulk jobs hold at most `DB_POOL_MAX` minus two slots, and always at least one** (`JobSlots.bulkSize`). It is one limit for
   all bulk consumers together. Two slots stay free, not one, because an email job can wait for a lock on its user's row.
2. **A bulk job waiting for its turn holds back no other job.** A freed slot goes to the first waiting job that may take it.
   Otherwise jobs still run in arrival order, so emails cannot keep a bulk job waiting forever.
3. **Every consumer in `src/worker.ts` says `bulk: true` or `bulk: false`.** A job is bulk when one person can queue many of
   them at once, or when one runs for seconds. An email job is not.

There is no new setting: the share follows `DB_POOL_MAX`.

## Options considered

- **A lower prefetch on the bulk consumer.** It gives the same result with one bulk queue, and is one line. Rejected: each
  consumer has its own prefetch, so two bulk queues would fill every slot again, and nothing would say so.
- **A priority on the email messages.** Rejected: RabbitMQ orders messages within one queue, and the emails have their own.
- **A second worker for bulk jobs.** It separates them fully, but it is another process to run, and the worker has no
  deployment yet (ADR-0040). An app with heavy bulk work can still do it later.
- **Share bulk work between organizations,** with a queue or a budget for each. Not now: the only bulk job is the test-data one,
  which production refuses, so there is nothing real to design it around. It is in `docs/reference/known-gaps.md`.

## Consequences

- With two slots or more, an email never waits for a bulk job to finish. Repeated on the new code, it waited as long as with no
  bulk jobs in the same run.
- A large batch takes longer: three of its jobs run at once and not five, even while no email waits.
- With `DB_POOL_MAX=1` there is nothing to keep free, and an email waits for a bulk job as before.
- One organization's bulk jobs still wait behind another's.

## Enforcement

- `__tests__/integration/queue/bulk-jobs-leave-room-for-emails.integration.test.ts`, on a broker and the database: an email is
  sent while every bulk job that may run is held. The control, which does not call them bulk, shows it waiting.
- `JobSlots.test.ts` and `RabbitMQConsumer.test.ts`: the share, the order, and a place given back once.
- `architecture.test.ts`: every consumer in `src/worker.ts` says whether its jobs are bulk.
