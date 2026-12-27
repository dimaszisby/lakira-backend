# Traces and metrics — Plan

- **Status:** Approved by the owner on 2026-12-27
- **Appetite:** 3 days
- **Date:** 2026-12-27
- **Issue:** #241 (audit finding N7)

## Context and goals

A fork gets logs on stdout and Sentry errors today, but no metrics and no traces. So nothing says which route is
slow, or where a slow request spent its time.

The goal is that a fork starts with the standard setup: OpenTelemetry in the code, off until it is given an
address, with a dashboard, example alerts and a setup checklist beside it. Sentry stays for errors.

Three ways were compared with the owner:

| Way                                               | Why it was or wasn't chosen                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| A. Sentry for everything                          | The least work, but it ties every fork to one vendor, and its free plan has one user                               |
| **B. OpenTelemetry, off until it has an address** | **Chosen.** The industry standard. Any backend that takes OTLP works, and a fork that doesn't want it pays nothing |
| C. B, plus our own Grafana in production          | Waits for the VPS (ADR-0042). B leaves it open: it is only another address                                         |

## Acceptance criteria

- **AC-1** With `OTEL_EXPORTER_OTLP_ENDPOINT` unset or blank, no OpenTelemetry SDK module is loaded and nothing is sent.
  _Why:_ a fork that doesn't want this must not pay for it.
- **AC-2** With it set, a request gives one trace with its route (`/api/v1/metrics/:id`) and its database, Redis and
  queue steps. _Why:_ it is the answer to "where did the time go".
- **AC-3** The metrics behind every dashboard panel arrive, including the use of Sequelize's own pool. _Why:_ the
  standard Postgres package only watches `pg-pool`, which Sequelize doesn't use.
- **AC-4** No trace or metric holds an email, token, cookie, header, query string, SQL text, IP address, user agent
  or error message. _Why:_ a probe on this app recorded an email in a query string, SQL and the caller's address.
- **AC-5** A caller cannot choose a trace id, force a request to be recorded, or create new metric series (through
  `Host` or an unknown path). _Why:_ the API is public, and each would let a stranger run up the bill or skew the data.
- **AC-6** Log lines written during a request carry `trace_id` and `span_id`, and a Sentry error carries the same trace id.
- **AC-7** With the collector down, requests still succeed, one warning is logged on failure and one line on recovery,
  and shutdown still ends within its 25 s deadline.
- **AC-8** Startup refuses a malformed address, one with a login in it, malformed headers, a sampling rate outside 0
  to 1, and Sentry tracing switched on beside OpenTelemetry. No message quotes the value.
- **AC-9** The local Grafana starts with one command, is reachable from this machine only, and shows the dashboard
  with data.
- **AC-10** The dashboard and the alerts name only metrics the app sends, and don't name Lakira, so a renamed fork's
  work unchanged.
- **AC-11** Setting the address but starting without the preload logs a warning, rather than silently sending nothing.

## Open questions

None.

## Out of scope

- Collecting logs into Grafana, and running a production Grafana. Both wait for the VPS.
- One trace across the frontend, the API and a queued job. The request id already joins the API's logs to the job's.
- Business metrics such as sign-ups. The how-to shows how to add one.
- Load testing, deploying the worker (#493), and closing N7, which only a dated audit run does.

## Decisions expected

ADR-0149 (how it starts, and what receives it), ADR-0150 (what may leave). Smaller ones are in
[decisions.md](decisions.md).

## Phases

0. **Documents and proof.** This kit and both ADRs. Three uncertain parts proved on the real app: the preload under
   `tsx`, full route names through nested routers, and `amqplib` under `amqp-connection-manager`.
1. **Core.** Settings and refusals, preload, traces, metrics, privacy filter, database pool metric.
2. **Joining up.** Log trace ids, Sentry, shutdown flush, collector and preload warnings, worker.
3. **For forks.** Compose service, dashboard, alerts, fork script, `Dockerfile`, image smoke.
4. **Gates, review, fixes, docs, pull request.**

## Risks

| Risk                                                    | If it happens                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------- |
| The preload misbehaves under `tsx` in development       | It didn't (D-06)                                                            |
| `amqplib` tracing conflicts with the connection manager | It didn't (D-06)                                                            |
| The module hook the libraries need is young             | It covers three packages, and loads only when telemetry is on               |
| Extra memory on staging                                 | Measured before it is switched on. Lower the sampling rate, or leave it off |
| 15 new production packages                              | The security delta and image smoke gates run                                |

## Rollback

Clear `OTEL_EXPORTER_OTLP_ENDPOINT` and restart. Reverting the pull request is safe: no migration, no stored data.

## Security and data

What leaves is decided by an allowlist (ADR-0150), before the exporter. The backend's credential is a new secret,
`OTEL_EXPORTER_OTLP_HEADERS`, masked in logs. The local Grafana has no login, so its ports are published on this
machine's loopback address only.

## Observability

The feature watches itself: one warning when the collector stops taking data, and one line when it takes it again.
`/api/v1/ready` doesn't check it.

## References

- Issue #241, and `docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md` (N7)
- [ADR-0021](../../../explanation/decisions/adr-0021-sentry-init-lifecycle.md),
  [ADR-0041](../../../explanation/decisions/adr-0041-logs-as-event-streams-on-stdout.md),
  [ADR-0042](../../../explanation/decisions/adr-0042-vps-compose-deployment-topology.md),
  [ADR-0091](../../../explanation/decisions/adr-0091-span-attributes-pass-an-allowlist.md)
