# ADR-0141 — Readiness follows `REDIS_REQUIRED`, and production may set it either way

- **Status:** Accepted
- **Date:** 2026-12-25
- **Related:** issue #438 (findings J66 and J69 of the dated run of 2026-12-19, `audit-2026-12-19.md`); issue #417, the
  question this record answers. Narrows decision 5 of
  [ADR-0057](./adr-0057-rate-limiters-answer-through-the-error-envelope.md). Changes the published spec
- **Origin:** the owner chose, on 2026-12-25, to keep allowing `REDIS_REQUIRED=false` in production, and approved the rest in
  the plan for #438

---

## Context

`/api/v1/ready` answered 503 whenever Redis did not answer. With `REDIS_REQUIRED=false` the API serves without Redis, for as
long as Redis is gone ([ADR-0122](./adr-0122-a-redis-that-is-not-required-is-retried-for-good.md)). A platform that reads
`/ready` would take every instance out of rotation, although each one could answer.

#417 asked whether production should be refused `REDIS_REQUIRED=false`, as
[ADR-0036](./adr-0036-refuse-production-unsafe-env-switches.md) refuses the switches that turn a
control off. When it was filed, the login lockout let every guess through while Redis was down. Since
[ADR-0121](./adr-0121-a-rate-limiter-counts-in-memory-while-redis-is-not-ready.md) it counts in memory, so the two settings
now compare differently. Measured on the built server through a 40 s outage, on one address:

| `REDIS_REQUIRED` | The process                       | Guesses before a 429 | After 40 s                                        |
| ---------------- | --------------------------------- | -------------------- | ------------------------------------------------- |
| `true`           | Stopped by itself at 29 s, exit 1 | 5                    | Restarted, Redis still down: 5 more, then 429     |
| `false`          | Stayed up                         | 5                    | Still 429; used Redis again 3 s after it returned |

## Decision

1. **A check the process can serve without is optional.** `createReadinessProbe` takes `optional`, the names of such checks.
   A failed one is reported, and the process stays ready.
2. **Redis is optional with `REDIS_REQUIRED=false`, and required otherwise.** While Redis is down, `/ready` answers 200 in the
   first case and 503 in the second. The body is the same: `status` is `degraded` and `checks.redis` is `fail`. The database
   is always required.
3. **Startup accepts `REDIS_REQUIRED=false` everywhere, production included.** The default stays `true` outside tests.
   `docs/reference/configuration.md` § Redis says when to choose each.
4. **The lockout and the limits a restart renews are accepted (J69).** Counts kept in memory end with the process, so with
   `true` a long outage gives an address five more guesses at each restart, about every 30 s. `SECURITY.md` lists it.

## Options considered

- **Refuse `false` in production, or in production and staging.** Rejected by the owner. It would guard against a lockout
  that no longer fails open, and force the setting that renews the lockout at each restart.
- **Leave `/ready` at 503 and say so in the reference.** Rejected: with `false`, an outage of Redis that the API survives
  becomes an outage of the API wherever a platform routes by readiness.
- **Answer 200 with `status: "ok"`.** Rejected: a monitor that reads only `status` would not see the outage.
- **Keep the memory counts across a restart,** in a file or in Postgres. Rejected: a second store for the limits, to cover
  the time Redis is down on a setting that has an alternative.

## Consequences

- **A monitor of an API with `REDIS_REQUIRED=false` reads `status` or `checks`, not the status code,** to learn that Redis is
  down.
- **The deploy smoke and the daily staging check are as strict as before.** They read `checks`, so a deploy whose Redis is
  down fails under both settings.
- **The spec's 200 for `/ready` lists `degraded`,** and the frontend's generated types change once.
- **With a Redis that hangs rather than refuses, `/ready` takes up to 2 s to answer 200,** the check's own limit. A probe
  needs a longer timeout than that, as it did before.

## Enforcement

- `__tests__/unit/shared/utils/readiness-probe.test.ts`: an optional check that fails or never settles leaves the probe
  ready and not ok; a required one does not.
- `__tests__/integration/health/ready.test.ts`: both settings, with Redis down, with the database down, and with both up.
- `__tests__/integration/smoke/run-smoke.test.ts`: the smoke fails, naming Redis, when `/ready` answers 200 without it.
- `__tests__/unit/lib/openapi-contract-polish.test.ts`: the spec's 200 lists `ok` and `degraded`, its 503 `degraded` alone.

## Links

- `src/shared/utils/readiness-probe.ts`, `src/app.ts` (`mountProbes`)
- `docs/reference/configuration.md` § Redis, `SECURITY.md` § Known gaps
