# ADR-0150 — Telemetry passes an allowlist before it leaves, and takes nothing from a caller

- **Status:** Accepted
- **Date:** 2026-12-27
- **Related:** Extends the rule of [ADR-0091](./adr-0091-span-attributes-pass-an-allowlist.md) from Sentry to
  OpenTelemetry, which [ADR-0149](./adr-0149-telemetry-starts-before-the-app.md) starts. Same aim as
  [ADR-0071](./adr-0071-sentry-11-collects-nothing-on-its-own.md) and
  [ADR-0059](./adr-0059-an-error-passed-to-the-logger-is-reduced-to-an-allowlist.md).
- **Origin:** issue #241, planned and approved on 2026-12-27; kit
  [`traces-and-metrics`](../../internal/initiatives/traces-and-metrics/README.md) D-03

---

## Context

Sentry's data passes a scrubber before it leaves. OpenTelemetry's traces never reach it, so they need a gate of their
own. A probe on this app, with the libraries' defaults, recorded a query string with an email address, the text of each
SQL statement, the caller's address and user agent, and an error's message and stack.

The API is public, so a caller also has a say in what is recorded. The standard `traceparent` header lets one choose a
trace's id and ask for it to be kept. The `Host` header reaches metrics, where each new value is a new series, and series
are what a backend bills.

## Decision

1. **Every trace passes one filter, in front of the exporter.** An attribute leaves only if it is on the list in
   `src/telemetry/scrubbing-exporter.ts`. The list is by exact name, and what it keeps is cleaned as Sentry's free text is.
2. **It is stricter than Sentry's list.** No URL or path leaves at all: the route says which endpoint it was, and an
   unknown path can hold anything. On an incoming request the server's address is dropped too, since it is the `Host` header.
3. **A database step keeps its operation** (`SELECT`), never its statement. **A recorded error keeps its type,** never its
   message or stack. Sentry holds those, cleaned.
4. **A step that the filter fails on is dropped,** and the first one is logged.
5. **A metric can be split only by the names in `src/telemetry/metric-views.ts`:** method, route, status, error type, and
   the like. All of them have few values, and none comes from a caller.
6. **No trace context is read or sent.** `traceparent` is ignored on the way in, and no request or job carries one out.
   Whether to record a request is decided here, by `OTEL_TRACES_SAMPLER_ARG`.
7. **Health checks aren't recorded,** as they aren't in the access log.

## Options considered

- **Turn off each unwanted attribute in each library.** Rejected: an update that adds one would send it.
- **Reuse Sentry's list as it is.** Rejected: it lets paths and full URLs through, cleaned by pattern. A backend for
  traces is meant to be searched, and the route is enough.
- **Filter in the collector.** Rejected: the data has left by then, and a fork may have no collector of its own.
- **Read `traceparent` so a frontend's trace joins.** Not now: it needs a rule for whom to trust. A fork that wants it
  registers a propagator in `src/telemetry/start.ts`.

## Consequences

- A trace doesn't say who made a request. The log line has the user's id where there is one, and shares the trace's id.
- An unknown path shows as `GET` with a 404. The access log has the path.
- A new attribute doesn't show up until it is added to the list, and `docs/reference/telemetry.md` names them all.
- An upgrade can only send less. A test runs the real libraries and fails if a planted value leaves.

## Enforcement

- `__tests__/unit/telemetry/scrubbing-exporter.test.ts`: planted values in every part of a trace.
- `__tests__/unit/telemetry/telemetry-process.test.ts`: the same through the real SDK, and a caller's `traceparent`,
  `Host`, unknown path and unknown method.
- `__tests__/integration/telemetry/telemetry.test.ts`: the real API and worker send no name that isn't on the lists.
- `__tests__/unit/telemetry/telemetry-doc.test.ts`: the reference page and the lists agree.
