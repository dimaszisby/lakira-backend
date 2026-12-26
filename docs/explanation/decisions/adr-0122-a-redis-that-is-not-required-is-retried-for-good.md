# ADR-0122 — A Redis that is not required is retried for good

- **Status:** Accepted
- **Date:** 2026-12-20
- **Related:** issue #430 (graded P2 by the dated run of 2026-12-19, `audit-2026-12-19.md`); issue
  #417, the open question whether production may set `REDIS_REQUIRED=false`. Amends a consequence
  of [ADR-0121](./adr-0121-a-rate-limiter-counts-in-memory-while-redis-is-not-ready.md), which
  carries a status note
- **Origin:** the plan for #430, approved by the owner on 2026-12-20. Decision 4 came from the pull
  request's review

> **Status note (2026-12-25).** With `REDIS_REQUIRED=false`, `/api/v1/ready` now answers 200 while Redis is gone, with
> `status: "degraded"` and `checks.redis: "fail"` ([ADR-0141](./adr-0141-readiness-follows-redis-required.md), #438). The 503
> named below holds with `true` only. #417 is answered there too: production may set either.

> **Status note (2026-12-25, #447).** Decision 2 now holds for the API alone
> ([ADR-0142](./adr-0142-only-the-api-stops-over-a-lost-redis.md)). The job worker sends email without Redis, so its client
> is retried for good whatever `REDIS_REQUIRED` says. The warning of decision 3 no longer names the setting.

---

## Context

The Redis client retries a lost connection 35 times, about 30 s, and then `reconnectStrategy`
returns an `Error`, which is node-redis 4's signal to stop. The client then stays closed for the
life of the process.

With `REDIS_REQUIRED=true` that is right: the process stops through `onRedisGivenUp`, and the
platform restarts it with a fresh client (#319 Y67). With `REDIS_REQUIRED=false` nothing brings the
client back. Since ADR-0121 the process keeps answering in that state, so the gap is quiet: the
limiters and the attempt counters count in memory, per instance, caching is skipped, and
`/api/v1/ready` answers 503, until someone restarts it. The dated run of 2026-12-19 reproduced it in
the production image: after a 10 s outage the API used Redis again about 2 s after it returned;
after a 60 s outage it had not, 90 s later.

## Decision

1. **Past the retry budget, a client that is not required keeps retrying every 5 s**
   (`RECONNECT_AFTER_BUDGET_MS`), for as long as Redis is gone. `reconnectStrategy` returns that
   delay for every attempt after the budget instead of an `Error`, so the client never stops.
2. **A required client gives up at the budget, as before,** and the process stops through
   `onRedisGivenUp`.
3. **Past the budget, the log goes quiet.** The warning "continuing without Redis" is logged once
   per outage, naming the interval, and the per-attempt error and "Reconnecting" lines stop until
   the client is ready again.
4. **The budget restarts on `ready`, not on `connect`.** node-redis emits `connect` when the socket
   opens, before authentication. Reset there, a Redis that accepts the connection and refuses the
   password reset the budget on every attempt: a required one was never given up on, and the
   outage warning repeated every cycle.

## Options considered

- **Reconnect on a timer after giving up**, with `connect()` on the closed client or a new one.
  Rejected: a second code path and more state for what the strategy already does, and a new client
  would have to be handed to every holder of the old one.
- **Keep `min(retries * 50, 2000)` for ever.** Rejected: a retry every 2 s, and an error line with
  each, about 1,800 an hour for as long as an outage lasts.
- **Leave it, and document a restart.** Rejected: the audit graded it P2, and a process that
  answers while degraded is not restarted by a platform that only watches liveness.

## Consequences

- **A process with `REDIS_REQUIRED=false` recovers from any outage on its own,** within about 5 s of
  Redis returning, the worker included: it shares the client.
- **It retries every 5 s for as long as Redis is gone,** one TCP connect each.
- **A long outage is visible through one warning,** `/api/v1/ready`'s 503 and the limiters' "counting
  in memory" line, not through a line per attempt.
- **A required Redis that accepts connections and refuses authentication is now given up on** at
  the budget, as one that refuses connections always was. Otherwise `REDIS_REQUIRED=true` is
  unchanged.
- **A short script that imports the client with `REDIS_REQUIRED=false` and no Redis does not exit
  by itself:** the 5 s retry timer keeps the event loop alive. It calls `disconnectRedis()`, as
  `scripts/measure-redis-pattern-delete.ts` does, and exits within 5 s.

## Enforcement

- `__tests__/unit/utils/redis-client.test.ts`: past the budget, a client that is not required gets
  the 5 s delay and never an `Error`; a required one gets the `Error`; the warning is logged once per
  outage, with no error or "Reconnecting" line after it, and again once the client was ready; a
  connect that fails authentication neither repeats the warning nor saves a required Redis from
  being given up on.

## Links

- `src/utils/redis-client.ts` (`reconnectStrategy`, `RECONNECT_AFTER_BUDGET_MS`, the `ready`
  handler)
- `docs/reference/configuration.md` § Redis
