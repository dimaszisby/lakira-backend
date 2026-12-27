# Traces and metrics — Checklist

## Phase 0 — Documents and proof

- [x] This kit, ADR-0149, ADR-0150, and the status notes on ADR-0038, ADR-0042 and ADR-0089
- [x] `tsx watch` with a preload records the same traces as the built app
- [x] Full route names through nested routers, a parameter included
- [x] A queued job is traced on both sides, and its database steps sit under it

## Phase 1 — Core

- [x] `src/config/zodEnv.ts` — the three settings and their refusals (AC-8)
- [x] `src/config/sensitive-keys.ts` — `OTEL_EXPORTER_OTLP_HEADERS` is masked
- [x] `src/config/connection-warnings.ts` — clear text in production
- [x] `src/instrument.ts`, with its named exemption in `eslint.config.mjs` (AC-1)
- [x] `src/telemetry/start.ts` — providers, instrumentation, sampling, no trace context from callers (AC-2, AC-5)
- [x] `src/telemetry/scrubbing-exporter.ts` — the allowlist (AC-4)
- [x] `src/telemetry/metric-views.ts` — what a metric may be split by (AC-4, AC-5)
- [x] `src/telemetry/database-pool-metrics.ts` — Sequelize's pool (AC-3)

## Phase 2 — Joining up

- [x] `src/utils/logger.ts` — `trace_id` and `span_id` (AC-6)
- [x] `src/utils/sentry-init.ts` — errors carry the trace id; Sentry's own tracing left unset (AC-6)
- [x] `src/utils/shutdown.ts` — telemetry is flushed, within a limit of its own (AC-7)
- [x] `src/telemetry/export-health.ts` — one warning, one recovery line (AC-7)
- [x] The API and the worker warn when the address is set and the preload is missing (AC-11)
- [x] Start scripts, `Dockerfile` and `scripts/image-smoke.sh` use the preload

## Phase 3 — For forks

- [x] `docker-compose.yml` — `grafana`, profile `observability`, loopback only (AC-9)
- [x] `observability/dashboards/api-overview.json` (AC-9, AC-10)
- [x] `observability/alerts/api.rules.yml` (AC-10)
- [x] `scripts/bootstrap-fork.sh` renames the new container

## Phase 4 — Finish

- [x] Gates
- [x] Review, and its fixes
- [x] `docs/how-to/operations/turn-on-observability.md`
- [x] `docs/how-to/development/see-traces-and-metrics-locally.md`
- [x] `docs/reference/telemetry.md`
- [x] Updated: `configuration.md`, `commands.md`, `environments.md`, `c4-context.md`, `fork-and-rebrand.md`,
      `read-application-logs.md`, `docs/README.md`, `.env.example`, the security and environment rules

## Discovered

- [x] The test collector took its host as a parameter; `request.test.ts` wants the loopback address written in each
      `listen`. Fixed in the helper.
- [x] The first dashboard showed `NaN` for a route with no recent request. Those rows are left out now.

## Acceptance

`process` is `__tests__/unit/telemetry/telemetry-process.test.ts`; `real app` is
`__tests__/integration/telemetry/telemetry.test.ts`.

- [x] AC-1 — `process`: with no address, only the API package is loaded and nothing arrives
- [x] AC-2 — `real app`: one trace with its route and its Postgres, Redis and queue steps
- [x] AC-3 — `real app`: every metric the dashboard and the alerts name, the pool of both processes included
- [x] AC-4 — `scrubbing-exporter.test.ts`, `process` and `real app`: planted values, none of which arrive
- [x] AC-5 — `process`: a caller's `traceparent`, `Host`, unknown path and unknown method
- [x] AC-6 — `process`: the log line and the Sentry error carry the trace's id
- [x] AC-7 — `process`, `export-health.test.ts`, `handle.test.ts`: one warning, one line on recovery, a bounded stop
- [x] AC-8 — `zodEnv.telemetry.test.ts`: each refusal, and that none quotes the value
- [x] AC-9 — by hand: one command, loopback ports, data in all 12 panels; `compose-ports.test.ts` holds the ports
- [x] AC-10 — `telemetry-doc.test.ts` and `real app`
- [x] AC-11 — `process`: the API and the worker, with and without the preload

Each of 20 protections was broken in a copy, one at a time, and a test failed for every one.

## Gates

Run on 2026-12-27, on Node 24.24.0.

| Gate           | Result                                                                       |
| -------------- | ---------------------------------------------------------------------------- |
| typecheck      | Pass                                                                         |
| lint           | Pass                                                                         |
| format         | Pass                                                                         |
| unit           | Pass: 3,242 tests in 250 files; statements 87.85%, threshold 60%             |
| integration    | Pass: 918 tests in 91 files, in four parts; statements 85.02%, threshold 70% |
| build          | Pass                                                                         |
| OpenAPI        | Pass, no change                                                              |
| security delta | Pass, nothing blocking                                                       |
| image smoke    | Pass, all 8 checks                                                           |

By hand: the five alerts fire on bad data and stay quiet on a normal day (`promtool test rules`). On the built app with
every request traced, a request took 0.6 ms more at the median, and the process 20 MB more when idle and 80 MB more
under load.
