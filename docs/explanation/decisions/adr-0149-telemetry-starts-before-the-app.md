# ADR-0149 — Telemetry starts before the app, and each deployment chooses what receives it

- **Status:** Accepted
- **Date:** 2026-12-27
- **Related:** Amends [ADR-0038](./adr-0038-observability-stack-as-attached-backing-service.md), which it accepts
  otherwise, and item 6 of [ADR-0042](./adr-0042-vps-compose-deployment-topology.md). What may leave is
  [ADR-0150](./adr-0150-telemetry-passes-an-allowlist.md). Logs stay as
  [ADR-0041](./adr-0041-logs-as-event-streams-on-stdout.md) has them. Beside
  [ADR-0089](./adr-0089-sentry-sample-rate-is-refused-outside-0-to-1.md), it adds a refusal for Sentry's sampling rate.
- **Origin:** issue #241, planned and approved on 2026-12-27; kit
  [`traces-and-metrics`](../../internal/initiatives/traces-and-metrics/README.md) D-01, D-02, D-04, D-05

---

## Context

ADR-0038 chose OpenTelemetry, compiled in and switched on by one address. Four things were open or no longer right:

- **Where it starts.** The record compares it to `if (env.SENTRY_DSN)` in `src/server.ts`. OpenTelemetry instruments a
  library as it is loaded, and by then `src/server.ts` has loaded them all. Started there, a request is recorded as
  `GET`, with no route and no database steps.
- **What receives it.** ADR-0038 says production uses a managed collector and never the Compose profile. ADR-0042 says the
  stack runs on the same server.
- **Sentry.** It can trace too, and since version 11 it doesn't share its tracing with OpenTelemetry.
- **The service's name.** `OTEL_SERVICE_NAME` holds one name, and this code runs as two processes.

## Decision

1. **Telemetry starts in a preload.** `src/instrument.ts` is loaded by `node --import` before the entry point, in every
   start command, the API's and the worker's. With no address it loads no OpenTelemetry SDK. With an address but no
   preload, the process warns at start-up.
2. **The app knows an address, and each deployment chooses what is behind it.** `OTEL_EXPORTER_OTLP_ENDPOINT` can name a
   managed service, or a stack on our own server. Neither ADR's sentence about production binds any more. The Compose
   profile stays for local use: it has no login and keeps its data in a container.
3. **The local stack is one container,** `grafana/otel-lgtm`, in `docker-compose.yml` under the profile `observability`,
   as the worker is under its own. ADR-0038 named a second Compose file and five containers.
4. **One system traces.** With an address set, startup refuses `SENTRY_TRACES_SAMPLE_RATE` above 0. Sentry keeps errors,
   and each one carries the trace's id.
5. **A service is named after the app and its process:** `<app>-api` and `<app>-worker`. There is no `OTEL_SERVICE_NAME`.
6. **What is sent, and where, comes from the validated settings only.** The packages are chosen one by one, not through
   `sdk-node`, which lets variables that `src/config/zodEnv.ts` never sees choose the exporter, the sampler and the
   propagator. The exporters still read OpenTelemetry's own variables for compression and a private certificate authority.

## Options considered

- **Start it at the top of `src/server.ts`.** Rejected: ES module imports run first, wherever the call is written.
- **Move the app behind a dynamic import, so the start can come first.** Rejected: it hides the entry point from the
  import rules, for the same result.
- **OpenTelemetry's own hook, `module.register`.** Rejected: it runs on a second thread, and Node is replacing it.
  `import-in-the-middle`, which OpenTelemetry uses underneath, has a synchronous one. It needs Node 24.11.1 or later. On
  an older one, telemetry stays off with a warning.
- **Sentry for traces and metrics as well.** Rejected with the owner: it ties each fork to one vendor.
- **Write our own Grafana into the production design now.** Rejected: there is no server yet, and it would be only
  another address.

## Consequences

- A start command that leaves out `--import` runs the app without telemetry. The warning says so.
- `src/instrument.ts` has a dynamic import, which lint refuses elsewhere under `src/`. It is a named exemption.
- Fifteen packages join the production dependencies, and `node_modules` grows by about 40 MB.
- Measured on the built app, with every request traced: a request takes about 0.6 ms more at the median and 3 ms more at
  the 95th percentile, and the process takes 20 MB more memory when idle and 80 MB more under load. The memory matters on
  a small server.
- An address that nothing answers doesn't stop the app. It logs one warning, and one line when data is taken again.

## Enforcement

- `__tests__/unit/telemetry/telemetry-process.test.ts` runs the real preload and SDK in a process of its own, against a
  collector of the test's: off, on, refused, with nothing answering, and without the preload.
- `__tests__/integration/telemetry/telemetry.test.ts` does it with the real API and worker, and holds the dashboard and
  the alerts to the metrics that arrive.
- `__tests__/unit/package-scripts.test.ts` and `__tests__/unit/dockerfile.test.ts`: each start command has the preload.
- `__tests__/unit/config/`: the settings' refusals.
