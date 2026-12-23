# ADR-0127 — A retry goes out on the channel its job came in on

- **Status:** Accepted
- **Date:** 2026-12-23
- **Related:**
  - issue #376 (finding Z62 of the dated run of 2026-11-29; #299);
  - amends [ADR-0005](./adr-0005-topic-exchange-with-parking-lot-dlx.md) § Retry and
    [ADR-0073](./adr-0073-dedup-per-queue-and-retry-tiers.md) (how a retry is published; where it
    waits is unchanged);
  - removes a consequence [ADR-0102](./adr-0102-a-channel-the-broker-closes-is-reopened.md)
    accepted (a job is parked while the retry publisher reopens);
  - keeps [ADR-0006](./adr-0006-separate-publisher-and-consumer-connections.md) (one connection per
    process, which the retry publisher already shared with the consumers) and
    [ADR-0080](./adr-0080-the-queue-fails-over-to-the-process.md) decision 2 (a returned
    message is a failed publish).
- **Origin:** the owner approved it on 2026-12-23, in the plan for #376.

---

## Context

The worker's consumers shared one `RabbitMQPublisher` for their retries. It had a channel of its
own. When the broker closed that channel, a job that failed while it reopened could not be
republished, so the consumer parked it: a job a retry would have fixed waited in the parking queue
for a person. ADR-0102 recorded this and accepted it.

Reproduced against a broker on 2026-12-23: with the publisher's channel closed by a 404, a job
whose handler threw `smtp down` once was parked on its first failure, with the reason
`retry-publish-failed` and the publish error `Channel closed`.

The channel the job came in on is up whenever its failure can be settled at all, since only that
channel can ack or nack it.

## Decision

1. **The consumer publishes a retry on the raw channel that delivered the job,** then acks the job
   on it once the broker confirms the retry. The worker has no retry publisher, and
   `ConsumerOptions` has no `publisher`.
2. **The channel is a confirm channel,** set so by name. It was one already, by the library's
   default.
3. **What a retry carries is unchanged,** apart from its body. It keeps the message id, the request
   id, the headers and the raised retry count, and it is persistent and mandatory. The body is now
   the bytes that came in; it was parsed and written again before.
4. **A retry the broker refuses or returns is parked** with the reason `retry-publish-failed`, and
   reported, as before.
5. **A channel that closes while the retry waits for its confirm settles nothing.** The publish
   fails and the nack after it throws, so the job is neither acked nor parked. The broker took it
   back with the channel and delivers it again, with its old retry count. If the retry had arrived
   before the close, both copies run and the dedup absorbs the second (ADR-0007).
6. **The publish has no timeout.** A closed channel fails the confirms it owes, and the
   connection's heartbeat closes a dead one.

## Options considered

- **Wait for the publisher's channel to reopen.** Rejected: it reopens after 1 s to 30 s, and does
  not reopen at all while a declaration is refused. The job would hold its prefetch place
  meanwhile, and need a bound of its own, after which it is parked again.
- **Nack with requeue when the publish fails.** Rejected: headers cannot change on a redelivery, so
  the retry count never moves and the job loops without a delay.
- **A retry publisher per consumer.** Rejected: more channels, and the same failure on each.
- **Dead-letter into the retry queue with a nack.** Rejected: a queue has one dead-letter exchange,
  and the work queues' is parking.

## Consequences

- **Nothing parks because of a channel other than the job's own.**
- **Under a broker memory or disk alarm,** RabbitMQ stops reading from connections that publish.
  A retry then waits for the alarm to clear, where the publisher gave up after 3 s and the job was
  parked. The job holds one prefetch place until then, and the shutdown's drain is still bounded.
- **A body that is not JSON is retried like any other failure** if its handler does not refuse it.
  Before, parsing it for the retry failed, and it was parked as `retry-publish-failed`. Every
  handler in the repository refuses one through `readJobBody`, which parks it at once.
- **The worker opens one channel fewer for retries.** A mismatched queue reports once per consumer
  (ADR-0103).
- **Still open, as ADR-0102 records:** a retry queue declared on the broker with other arguments
  closes the consumer's channel each time a job fails, until the queue is fixed.

## Enforcement

- `__tests__/unit/shared/infrastructure/queue/RabbitMQConsumer.test.ts` › "a retry":
  - it goes out on the job's channel with the bytes, ids and count above, and the job is acked only
    once it is confirmed;
  - a returned retry is parked, though the broker confirms it too;
  - a channel that closes under it leaves the job neither acked nor parked.
- `__tests__/integration/queue/failure-paths.integration.test.ts`, against a broker: a failed job
  comes back with its count raised, with no publisher open.

## Links

- `src/shared/infrastructure/queue/RabbitMQConsumer.ts`, `src/worker.ts`, `src/worker-shutdown.ts`
- Audit: `docs/internal/audits/saas-readiness/audit-2026-11-29.md` (Z62)
