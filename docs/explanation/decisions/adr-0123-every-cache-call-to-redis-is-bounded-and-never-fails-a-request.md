# ADR-0123 — Every cache call to Redis is bounded and never fails a request

- **Status:** Accepted
- **Date:** 2026-12-21
- **Related:** issues #433 (J60, J61, J63, J64) and #434 (J62, with J44), graded by the dated run of
  2026-12-19 (`audit-2026-12-19.md` § 6). Extends decision 5 of
  [ADR-0121](./adr-0121-a-rate-limiter-counts-in-memory-while-redis-is-not-ready.md), which carries a
  status note, to every cache call. Moves the walk of
  [ADR-0087](./adr-0087-cache-pattern-deletes-walk-together-in-large-pages.md), unchanged, from
  `invalidateCacheByPattern` to `deleteCacheByPattern`
- **Origin:** the plan for #433 and #434, approved by the owner on 2026-12-21. The three log
  switches came from the live check, and SCAN's side and the walk's budget from the pull request's
  review

> **Status note (2026-12-25).** A metric write clears what the other features cached about the metric (#437 J42, J43). It
> cleared only the metric's own list and entry, and a delete did so before the row was gone. So a category's count was wrong
> for up to 10 minutes, a deleted metric's settings and logs answered for up to 5, and a chart kept an old unit for 2.
> `ClearMetricCaches` in the metric feature lists what each write changes. Each feature that owns the keys clears them through
> an adapter that `src/composition/` hands in, all at once and after the commit.

> **Status note (2026-12-25, #447 H63).** While Redis is silent, a read or a store waits 50 ms rather than 500, from the
> second command on ([ADR-0121](./adr-0121-a-rate-limiter-counts-in-memory-while-redis-is-not-ready.md)'s note has the rule).
> A clear always gets the full 500 ms, and its walk the 2 s: given up early, it would leave old entries until their TTL.

---

## Context

ADR-0121 made an outage safe: while the client is not ready, nothing waits on Redis. A Redis that
is up but unwell was not covered.

- **Connected but silent** (a paused container, a saturated host): `isReady` stays true, and node-redis
  4 has no command timeout. Only the limiters and the attempt counters had the 500 ms deadline, so a
  cached read and every clear after a write waited with no limit. `GET /metrics` and a log create had
  no answer after 15 s. `CreateMetric` cleared inside its transaction, so five creates held the
  default pool, and the dummy-log job held its worker slot while it cleared.
- **Refusing writes** (out of memory with `noeviction`, or `MISCONF` after a failed snapshot): the
  chart and category reads stored their answer before returning it and answered 500 when the store
  failed. Three invalidators rethrew, so a log, category or settings write committed and then
  answered 500, and a client that retried a log sent without `loggedAt` wrote it twice. The metric
  invalidator swallowed the same failure (J44).
- **A clean stop** awaited `QUIT` with no limit, and ran out its 25 s deadline.

## Decision

1. **Every cache call goes through one module**, `src/shared/cache/redis-cache.ts`: `readCache`,
   `writeCache`, `deleteCacheKey` and `deleteCacheByPattern`. Each skips Redis while the client is not
   ready, and runs each command within `REDIS_COMMAND_DEADLINE_MS` (500 ms, `withinDeadline`).
2. **None of them throws.** A failure or a timeout is a miss, or nothing stored or deleted. No
   invalidator rethrows, and the ports they implement say they never reject.
3. **A walk has a budget of four deadlines** (`WALK_BUDGET_MS`, 2 s) as well as the deadline per
   round trip. Past it, or at a failed round trip, the walk stops and leaves the entries it did not
   reach.
4. **A computed answer is stored after it is returned.** The chart repository and the category list
   store through `runInBackground`, as `cacheMiddleware` already did.
5. **No cache call runs inside a database transaction.** `CreateMetric` clears after its transaction
   commits, as every other write already did.
6. **A queue job frees its worker slot before it clears caches.** `GenerateDummyMetricLogsHandler`
   calls `afterTransaction` (ADR-0119) once its transaction settles.
7. **A clean stop waits on `QUIT` for one deadline.** Past it, `disconnectRedis` unrefs the client and
   returns: node-redis cannot drop the socket once `QUIT` is sent, and the shutdown exits the process.
8. **A cache problem is logged once each way, per side.** There are three switches: reads, stores and
   deletes. Each logs one warning when it starts failing and one line when it answers again. A SCAN
   counts as part of a clear: its failure opens a delete episode, and its success ends none.
9. **Only a listed set of files imports `redisClient`**: the client module, this module, the
   limiters' store, auth's wiring of the attempt counters, and `app.ts`, whose readiness probe has its
   own timeout.

## Options considered

- **One log switch for every call, or one for reads and one for writes.** Rejected after the live
  check. A Redis refusing writes still answers reads, so a single switch logged a recovery on each read
  and a warning on each store. Out of memory, Redis refuses a store but allows a delete, which frees
  memory, so a single write switch flapped too.
- **A circuit breaker that skips Redis for some seconds after a timeout.** Not taken here, because the
  limiters have none. During a hang a request pays one deadline per cache call, about 0.5 s in the live
  check, which the issue's expectation allows. A follow-up if that cost matters.
- **Clearing in the background after a write.** Rejected: with Redis healthy, a user would read their
  own list from the cache from before their write.
- **Retrying a failed clear later.** Rejected: more state, for entries that expire anyway.

## Consequences

- **A write that committed answers 2xx whatever Redis does.** When Redis refuses or misses a delete,
  the entries it held stay until their TTL: up to 600 s for a single category, 60 to 300 s for the
  lists and 120 s for the charts. Issue #434 chose this over a 500, which invites a retry that writes
  again.
- **While Redis hangs, each cache call costs up to 500 ms, and a clear up to the walk's 2 s.** Answers
  come from the database. node-redis keeps the commands it was sent queued until the socket dies.
- **A slow walk on a very large keyspace is cut at 2 s.** ADR-0087 measured about 100 pages at 100k
  keys, each a few milliseconds, well inside the budget. A walk cut short is logged as a failed delete.
- **A read is a miss on any failure,** so the cache never answers anything but what it holds.
- **Storing in the background** keeps the order of commands on the one connection: a store is sent
  before the answer returns, so it is ahead of any later clear.

## Enforcement

- `__tests__/unit/shared/cache/redis-cache.test.ts`:
  - each call gives up at the deadline and never throws on a refusal;
  - a walk stops at a failed page or past its budget;
  - each switch logs once each way and does not flap while another side fails.
- `__tests__/integration/api/cache-unwell-redis.test.ts`, with `ENABLE_REDIS_INTEGRATION=true`:
  - with the real client's commands hanging, the category list, both charts, a log write and more
    metric creates than the pool holds all answer promptly;
  - with writes refused, the reads answer 200 and the writes 201, and a log write is one row.
  - Against the code before this record, it hangs, and the pool runs out.
- `__tests__/unit/architecture.test.ts`: only the listed files import `redisClient`.
- The unit tests of `CreateMetric` (clears after commit, not on a rollback) and of
  `GenerateDummyMetricLogsHandler` (frees its slot before it clears).

## Links

- `src/shared/cache/redis-cache.ts`, `src/utils/redis-deadline.ts`, `src/utils/redis-client.ts`
  (`disconnectRedis`)
- `.claude/rules/api-design.md` § Response caching; `.claude/rules/security.md` § Rate Limiting
