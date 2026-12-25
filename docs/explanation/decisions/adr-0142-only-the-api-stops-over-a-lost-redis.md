# ADR-0142 — Only the API stops over a lost Redis

- **Status:** Accepted
- **Date:** 2026-12-25
- **Related:** issue #447 (finding H62 of the dated run of 2026-12-22). Narrows decision 2 of
  [ADR-0122](./adr-0122-a-redis-that-is-not-required-is-retried-for-good.md), which carries a status note, and follows
  [ADR-0141](./adr-0141-readiness-follows-redis-required.md)
- **Origin:** the owner chose, on 2026-12-25, that the worker keeps running, and approved the rest in the plan for #447

---

## Context

With `REDIS_REQUIRED=true`, the default outside tests, a process whose Redis is gone past the retry budget, about 30 s, stopped
and let the platform restart it. The API and the job worker each did.

The worker needs Redis for no email. It holds the client because the auth feature opens one for the login lockout, which a
worker never uses. Its one other use is the job that generates dummy logs, which clears the metric caches when it is done.
So a Redis outage stopped every email: verification, password reset, invites and account notices. Measured on the built worker
through a 40 s outage, with an email queued at 38 s:

| The worker | At 38 s                         | The queued email | Redis back              |
| ---------- | ------------------------------- | ---------------- | ----------------------- |
| Before     | Stopped, exit 1                 | Not sent         | Needed a restart        |
| After      | Running, connected to the queue | Sent             | Used it again by itself |

## Decision

1. **A process needs Redis when it registers `onRedisGivenUp`.** The API registers its shutdown; the worker registers nothing.
2. **`REDIS_REQUIRED` decides for a process that registered.** With `true`, the API gives up at the budget and stops, as
   before. With `false`, it goes on.
3. **A process that registered nothing never gives up,** whatever the setting says. Its client retries every 5 s past the
   budget, as ADR-0122 decided for a Redis that is not required, with the same single warning per outage.

## Options considered

- **Keep stopping the worker.** Rejected by the owner. Under a restart policy, emails would go out only in the 30 s or so
  each new process lives.
- **Open no Redis client in the worker.** The cleanest end state, but the client connects when it is imported, and the auth
  feature's wiring imports it. That is a change to how every process is wired, for a client that now costs one connection.
- **A setting of its own for the worker.** Rejected: a second switch for a question with one right answer.

## Consequences

- **An outage of Redis no longer delays an email.**
- **The dummy-log job cannot clear the caches during an outage,** so old figures show until their TTL, 10 minutes at most. It
  makes test data, and a clear is skipped the same way in the API.
- **A worker that lost Redis is reported by one warning in its log,** not to Sentry and not by a restart.
- **A short script that imports the client must close it,** with `REDIS_REQUIRED=true` too: its retry timer keeps the process
  alive. ADR-0122 says so for `false`.

## Enforcement

- `__tests__/unit/utils/redis-client.test.ts`: with no handler, a required Redis is retried every 5 s and never reported as
  given up; with one, it is given up on; one that is not required never calls the handler.
- `__tests__/unit/architecture.test.ts`: `src/server.ts` is the only caller of `onRedisGivenUp`.

## Links

- `src/utils/redis-client.ts` (`onRedisGivenUp`, `stopOverRedis`), `src/worker.ts`
- `docs/reference/configuration.md` § Redis
