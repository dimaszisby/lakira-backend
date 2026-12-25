# ADR-0007 — `processed_messages` table for idempotency

- **Status:** Accepted
- **Date:** 2026-04-20
- **Origin:** `ADR-004` in the RabbitMQ kit — [`rabbitmq`](../../internal/initiatives/rabbitmq/decisions.md)

> **Status note (2026-10-20).** The key is `(message_id, queue)` since
> [ADR-0073](./adr-0073-dedup-per-queue-and-retry-tiers.md): keyed on `message_id` alone, a second
> queue bound to the same routing key skipped its copy as a duplicate. `processed_at` is indexed.

> **Status note (2026-12-07).** A record can be pending since [ADR-0108](./adr-0108-a-job-commits-its-record-as-pending-then-sends.md) (#310, #378):
> `completed_at` is null while an email job that committed its record is still sending. A copy that
> finds a pending record retries while the send may be running, and runs the job again once its
> bound has passed. A record written with no state is complete, as before.

> **Status note (2026-12-25).** The cleanup named in Consequences is deliberately not built (#425, K62):
> it needs a retention longer than any replay from the parking queue, and a scheduler this codebase does
> not have. The growth is an accepted gap, the first row of
> [`known-gaps.md`](../../reference/known-gaps.md), until volume makes it matter.

---

## Context

RabbitMQ is at-least-once. Network partitions and consumer restarts
cause redelivery. Without dedup, a handler may insert a DB row twice.

## Decision

Add `processed_messages(message_id PK, queue, processed_at)`.
Consumer handlers check this table and insert inside the same DB transaction as
the side effect. A duplicate `message_id` triggers a PK conflict → handler
acks and skips.

## Consequences

Extra DB write per message. Table grows unbounded — a periodic
cleanup job (delete rows older than N days) should be added in a follow-up.
