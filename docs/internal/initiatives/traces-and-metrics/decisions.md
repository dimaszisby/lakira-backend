# Traces and metrics — Decisions

## D-01 — OpenTelemetry, off until it has an address; Sentry stays for errors

- **Status:** Accepted (chosen by the owner)
- **Date:** 2026-12-27
- **Promoted to:** [ADR-0038](../../../explanation/decisions/adr-0038-observability-stack-as-attached-backing-service.md),
  accepted as amended by [ADR-0149](../../../explanation/decisions/adr-0149-telemetry-starts-before-the-app.md)

**Context.** ADR-0038 had waited for an answer since 2026-08-17.
**Decision.** Way B of the plan, with a starter dashboard, example alerts and a setup checklist for forks.
**Consequences.** The app knows an address and nothing about what is behind it.

## D-02 — Telemetry starts in a preload, before the app is loaded

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-27
- **Promoted to:** [ADR-0149](../../../explanation/decisions/adr-0149-telemetry-starts-before-the-app.md)

**Context.** The libraries are instrumented as they are loaded. Started from `src/server.ts`, after its imports, a
probe recorded one step named `GET`, with no route and no database steps.
**Decision.** `src/instrument.ts`, loaded by `node --import`.

## D-03 — What may leave is an allowlist, and callers set nothing

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-27
- **Promoted to:** [ADR-0150](../../../explanation/decisions/adr-0150-telemetry-passes-an-allowlist.md)

## D-04 — The packages are chosen one by one, not through `sdk-node`

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-27

**Context.** `@opentelemetry/sdk-node` sets everything up in one call. It also lets `OTEL_*` variables choose the
exporter, the sampler and the propagator, and brings exporters this app doesn't use.
**Decision.** The trace and metric SDKs, the two OTLP exporters, and the instrumentation for HTTP, Express, `pg`,
Redis, `amqplib` and the Node runtime.
**Options considered.** `sdk-node`: rejected, a variable that no schema checks could change what is sent.
**Consequences.** Adding a signal or a library is a line in `src/telemetry/start.ts`.

## D-05 — The service name comes from the app's name

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-27

**Context.** ADR-0038 planned an `OTEL_SERVICE_NAME`. The API and the worker are two services in a backend's eyes.
**Decision.** `<app>-api` and `<app>-worker`, where `<app>` is `APP_NAME` without `-backend`. No setting.
**Options considered.** `OTEL_SERVICE_NAME`: rejected, one value for both processes would merge them, and a fork
that copies it would report under this app's name.
**Consequences.** `bootstrap-fork.sh` renames the package, and so the services.

## D-06 — Proved on the real app before building

- **Status:** Accepted
- **Date:** 2026-12-27

**Context.** Three parts could have changed the design.
**Decision.** None did. With a throwaway preload, the built API, `tsx watch` and the worker each recorded:
`GET /api/v1/metrics/:id` with its Postgres and Redis steps; `publish lakira.jobs` in the API's trace; and the job in
the worker with its 9 database steps under it.
**Consequences.** `amqplib` stays in. The hook for ES modules covers `express`, `redis` and `amqplib`.

## D-07 — Three details the build settled

- **Status:** Accepted
- **Date:** 2026-12-27

**Context.** Found while building, none of them in the plan.
**Decision.**

- **Metrics every 10 seconds in development,** and every minute elsewhere. A minute is what a hosted backend's free plan
  counts on; while developing, it makes a graph look broken.
- **The log has the ids of recorded traces only.** With a sampling rate below 1, the id of any other leads nowhere.
- **`import-in-the-middle` is a dependency of its own.** OpenTelemetry's hook for ES modules is the asynchronous one, and
  this app needs the synchronous one from the same package.
