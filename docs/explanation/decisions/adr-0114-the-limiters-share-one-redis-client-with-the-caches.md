# ADR-0114 — The rate limiters share one Redis client with the caches

- **Status:** Accepted
- **Date:** 2026-12-12
- **Related:** issue #319 (finding N9 of the dated run of 2026-11-14); measured as
  [ADR-0087](./adr-0087-cache-pattern-deletes-walk-together-in-large-pages.md) measured; issue
  #266, tracked key sets, which owns the cost of the walk itself
- **Origin:** the plan of #319 PR 2, which fixed the rule before the run: split the client if a
  limiter's p99 rises by more than 5 ms during a write at 100k keys

> **Status note (2026-12-31).** Measured again for #561, and the 5 ms rule below was passed in some
> runs. The owner kept the one client, because a second one was measured too and saves almost
> nothing. See [Measured again](#measured-again-2026-12-30). The decision is unchanged.

> **Status note (2026-12-18).** The limiters no longer use `rate-limit-redis`'s `RedisStore`:
> [ADR-0121](./adr-0121-a-rate-limiter-counts-in-memory-while-redis-is-not-ready.md) (#420) gives
> them `RedisOrMemoryStore`, which counts with one `EVAL` per hit, on the same shared client. The
> measuring script times that store now. The measurement below was taken with `RedisStore`, and
> the decision is unchanged.

---

## Context

One node-redis client, `redisClient` in `src/utils/redis-client.ts`, serves:

- the rate limiters' stores;
- the login lockout and the credential counter;
- every cache;
- the pattern deletes that clear the caches after a write.

A pattern delete walks the keyspace with `SCAN`. The audit asked whether that walk, sharing a
connection with the limiters, slows the limiters enough to give them a client of their own.

## Measurement

`scripts/measure-redis-pattern-delete.ts`, three runs on 2026-12-12:

- **Setup:** Redis 7 in a throwaway container, a round trip of about 1.2 ms, and the code on `dev`
  at f3794fb.
- **What it times:** a limiter's `increment` through a `RedisStore`, built as `maybeCreateStore`
  builds it, both alone and while the real `MetricLogCacheRedis.invalidate` runs.

| Keys  | Limiter p99 alone | Limiter p99 during a write | Rise          | Write waited  |
| ----- | ----------------- | -------------------------- | ------------- | ------------- |
| ~1k   | 1.9 ms            | 3.7 ms                     | 1.7 ms        | 8.5 ms        |
| ~10k  | 1.7 ms            | 3.2 ms                     | 1.5 ms        | 43 ms         |
| ~100k | 1.7 to 2.7 ms     | 4.7 to 7.1 ms              | 3.0 to 4.4 ms | 441 to 639 ms |

Every run is under the 5 ms rule. ADR-0087's run of 2026-11-06 found a 2.6 ms rise.

## Measured again (2026-12-30)

The same script at 100k keys, for #561, with today's code, with the limiter on a connection of its
own, and with the code of the first measurement (f3794fb). The computer was slower during the first
half of the runs, so the halves are kept apart. Each cell is the rise of the limiter's p99 during a write.

| Limiter's connection           | Slower half           | Faster half           |
| ------------------------------ | --------------------- | --------------------- |
| Shared, today's code           | 5.5 to 6.1 ms, 7 runs | 2.9 to 3.5 ms, 6 runs |
| Its own, today's code          | 5.3 to 5.7 ms, 4 runs | 3.0 to 3.5 ms, 3 runs |
| Shared, the code of 2026-12-12 | not measured          | 2.8 to 4.2 ms, 3 runs |

- **The rule was passed in the slower half only.** The code did not get slower: in the faster half,
  today's code and the code of 2026-12-12 give about the same rise.
- **A second connection would not help.** Between the medians it saves 0.1 ms in the slower half and
  nothing in the faster one. The limiter waits inside Redis, as "Options considered" expected.
- **The write is still the slow part:** its invalidation waited 420 to 624 ms.
- The script has no option for a second connection. Those runs used a copy of it in which the
  limiter's store got a client of its own.

## Decision

The limiters keep sharing the one client. Nothing is split.

## Options considered

- **A second client for the limiters, lockout and counters.** It would take the limiters out of the
  queue on their own connection, but not out of Redis's. Redis runs one command at a time for
  every client, and at 100k keys it spent 190 to 320 ms of its own time on each write's walk. A
  second connection waits behind that just the same. What it could save is under the threshold
  that was set before the run. Its cost is a second connection per process, plus a second
  connect, give-up and shutdown path in `redis-client.ts`, where the first took several fixes (#319 Y67).

## Consequences

- **The write is the slow part, not the limiter.** A write's invalidation waits 441 to 639 ms at
  100k keys, over its own 100 ms rule. That is #266's: tracked key sets replace the walk once
  `DBSIZE` passes 10k. It stays deferred, since nobody runs a keyspace that size.
- **Revisit this when either of these happens:**
  - the script shows a limiter's p99 rising by more than 5 ms, and a run with the limiter on a
    connection of its own shows that it would remove that rise (the second half was added on
    2026-12-31: the rise alone changes with the computer's speed and does not say whether a split helps);
  - #266 is fixed. With no walk left, the question goes away rather than needing an answer.

## Enforcement

None in code. The script stays and is the way to re-measure. Its output is kept in this
record, not in a log.

## Links

- `scripts/measure-redis-pattern-delete.ts`
- `src/utils/redis-client.ts`, `src/shared/middleware/rate-limiter.ts` (`maybeCreateStore`)
- `audit-2026-11-14.md` § 4, the N9 row
