# ADR-0121 — A rate limiter counts in memory while Redis is not ready

- **Status:** Accepted
- **Date:** 2026-12-18
- **Related:** issue #420 (finding K61, graded P2 by the dated run of 2026-12-16,
  `audit-2026-12-16.md` § 6); issue #417, the open question whether production may set
  `REDIS_REQUIRED=false`. Amends decision 5 of
  [ADR-0032](./adr-0032-account-lockout-redis-sliding-window.md); both it and
  [ADR-0114](./adr-0114-the-limiters-share-one-redis-client-with-the-caches.md) carry a status note
- **Origin:** the owner chose "memory, either way" and a store of our own, in the plan for #420 on
  2026-12-18. The counters' memory and the deadline came from the pull request's security review

> **Status note (2026-12-25).** The memory each limiter and counter keeps has a limit: 50,000 keys, about 7.5 MB (#435 J6).
> It had none, and past 10,000 keys each new one scanned them all, at 100 to 150 µs. The keys now sit in two maps that take
> turns, so ended windows are dropped a map at a time and nothing is scanned. Past the limit the oldest counts are forgotten,
> 25,000 at once. The other choice, to refuse new keys, would lock out every new client for as long as a flood lasts.
> Forgetting a count early takes at least 25,000 new keys inside one window, on one instance, while Redis is out.

> **Status note (2026-12-28, #248).** The contract run no longer sends wrong current passwords by
> design (decision 4): it sends real ones, and `schemathesis.toml` excuses no status. Under
> `DISABLE_RATE_LIMITING` the counters still let an attempt through, as the limiters do.
>
> **Status note (2026-12-25, #447 H63).** The 500 ms of decision 5 is paid once, not by every command. After one goes
> unanswered, a command gets 50 ms (`REDIS_SILENT_DEADLINE_MS`), until one completes, a late one included. A login sends four in
> a row, so with a silent Redis it took 2.1 s, and a password change 2.3 s; now each takes under 0.8 s. Commands are still
> sent, and counted in memory when they get no answer, so no limit changes. Not skipped, as a circuit breaker would: a skipped
> clear leaves an old cache entry, and it needs a timer to try again.

---

## Context

The rules said that with `REDIS_REQUIRED=false` and Redis not connected, the rate limiters fall
back to an in-memory, per-instance store and the API keeps answering. The dated run of 2026-12-16
found that this fallback could not be reached, and that a Redis outage failed every rate-limited
route whatever `REDIS_REQUIRED` said. It had three causes:

- **The store was chosen once, at import.** `maybeCreateStore` tested
  `!REDIS_REQUIRED && !redisClient.isOpen`. `redis-client.ts` connects on import, and `isOpen` is
  true from the moment `connect()` is called, so every limiter got a Redis store in every process
  outside tests.
- **`isOpen` does not mean usable.** It stays true while the client reconnects. Commands waited in
  node-redis's offline queue until the reconnect budget (about 30 s) gave up, then rejected, and the
  limiter rethrew: the request answered 500 after about 25 s. The login lockout, the credential
  counter and every cache tested `isOpen` too, and waited the same way.
- **`rate-limit-redis` loaded its Lua scripts in its constructor** and kept the promise unawaited.
  With Redis down from boot, it rejected unhandled, and the API stopped through
  "Unhandled Rejection".

## Decision

1. **Each limiter's store checks readiness on every call.** When the client is ready, it counts in
   Redis; when it is not, or a command fails or does not answer within 500 ms, that call counts in
   the limiter's own memory, per instance, in the same window (`FixedWindowCounts`). The switch is
   logged once per transition, not per request.
2. **`REDIS_REQUIRED` decides only whether the process stops.** With `true`, a Redis that stays
   unreachable past the retry budget stops the process through its shutdown, as before (#319 Y67);
   until then the limiters count in memory. With `false`, they count in memory for as long as Redis
   is gone.
3. **Every Redis caller tests readiness, not `isOpen`, and the client queues nothing offline**
   (`disableOfflineQueue`). A command sent while the client is not ready fails at once, and the
   caches and their invalidations skip. `isRedisReady()` in `src/utils/redis-client.ts` is the one
   test.
4. **The login lockout and the credential counter count in memory too,** in the same window, when
   Redis is not ready, fails, or does not answer within 500 ms, and refuse past their threshold
   as before. Until this record they let every attempt through then (ADR-0032 decision 5). They
   still do under `DISABLE_RATE_LIMITING`, which startup refuses in production and staging: the
   contract run has no Redis and sends wrong current passwords by design, and `schemathesis.toml`
   must not excuse a 429 that would hide a real limiter bug.
5. **A Redis that stops answering is given 500 ms** (`withinDeadline`,
   `src/utils/redis-deadline.ts`). `isReady` stays true on a socket that went silent, or a Redis
   busy with a slow script, and node-redis 4 has no command timeout of its own.
   _Extended by [ADR-0123](./adr-0123-every-cache-call-to-redis-is-bounded-and-never-fails-a-request.md)
   (#433, #434, 2026-12-21): the deadline held for the limiters and the counters only, and a cache
   call waited with no limit. Every cache call now has it._
6. **The store is ours, not `rate-limit-redis`.** `RedisOrMemoryStore` in
   `src/shared/middleware/rate-limiter.ts` keeps a window equivalent to the one `rate-limit-redis`
   4.3.1 kept, from the first hit, through `EVAL`, under the same `rl:<name>:` keys and with the
   same reply, so the counts in Redis carry across the deploy. A key left with no expiry starts a
   new window rather than counting on. Nothing is sent when it is built.

## Options considered

- **Memory only with `REDIS_REQUIRED=false`, and 503 with `true`.** Stricter, but a Redis blip
  becomes an outage of every rate-limited route, login included, for up to the retry budget.
  Rejected by the owner.
- **`passOnStoreError`: fail open, no limiting.** The simplest change, but nothing would bound
  registration, password-reset or invite emails while Redis is down.
- **Keep `rate-limit-redis`, built lazily once Redis is ready.** Its constructor still sends
  `SCRIPT LOAD` and keeps the promise unawaited, so a drop right after it is built still rejects
  unhandled. Guarding that means reaching into the library's own fields.

## Consequences

- **An outage widens every limit by the number of instances,** as the configuration reference
  already says of `REDIS_REQUIRED=false`. It now also holds for the retry budget before a required
  Redis stops the process.
- **After the retry budget with `REDIS_REQUIRED=false`, the client does not reconnect,** as before
  this record, so the limiters count in memory until the process restarts. Not changed here.
  _Superseded by [ADR-0122](./adr-0122-a-redis-that-is-not-required-is-retried-for-good.md)
  (#430, 2026-12-20): past the budget such a client is retried every 5 s, and the process uses
  Redis again within about 5 s of its return._
- **We own a short Lua script.** One dependency goes.
- **A cache invalidation is skipped while Redis is not ready.** Before, it waited in the offline
  queue and ran on reconnect. An entry written before the outage then lives out its TTL. Logging
  each skip would flood the log for as long as an outage lasts.
- **The lockout holds per instance during an outage,** not across them. Before, it did not hold
  at all.
- **Counts in memory are dropped when Redis comes back,** and the Redis counts resume where they
  were. A client can get up to one extra window's budget across the switch.

## Enforcement

- `__tests__/unit/shared/middleware/rate-limiter.test.ts`: a store counts in Redis when the client is
  ready and in memory when it is not, a command fails or it does not answer in time, whatever
  `REDIS_REQUIRED` says; it logs the switch once each way; building it sends nothing.
- `__tests__/unit/features/auth/infrastructure/providers/loginLockout.test.ts`: with Redis not
  ready or silent, the lockout counts in memory and refuses past the threshold.
- `__tests__/unit/utils/redis-deadline.test.ts`, `__tests__/unit/utils/fixed-window-counts.test.ts`.
- `__tests__/integration/middleware/rate-limit-redis-outage.test.ts`, with
  `ENABLE_REDIS_INTEGRATION=true`: the store counts in the real Redis with the window as its TTL,
  and a client that cannot reach its server answers from memory at once.
- `__tests__/unit/utils/redis-client.test.ts`: the client is built with `disableOfflineQueue`.

## Links

- `src/shared/middleware/rate-limiter.ts` (`RedisOrMemoryStore`, `maybeCreateStore`)
- `src/utils/redis-client.ts` (`isRedisReady`), `src/utils/redis-deadline.ts`,
  `src/utils/fixed-window-counts.ts`
- `src/features/shared/auth/infrastructure/providers/attemptCounter.ts`
- `docs/reference/configuration.md` § Redis
- `audit-2026-12-16.md` § 6, K61
