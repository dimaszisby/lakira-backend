# Traces and metrics

**Status:** Finished 2026-12-27, in the pull request that closes #241.
**Issue:** #241 · **Slug:** `traces-and-metrics` · **Branch:** `feat/241-traces-and-metrics`

Standard kit. Decisions promote to
[ADR-0149](../../../explanation/decisions/adr-0149-telemetry-starts-before-the-app.md) and
[ADR-0150](../../../explanation/decisions/adr-0150-telemetry-passes-an-allowlist.md), and accept
[ADR-0038](../../../explanation/decisions/adr-0038-observability-stack-as-attached-backing-service.md).

**Why now.** This codebase is forked to start new apps. The owner wants each one to begin with the standard
observability setup in place, instead of building it again (owner, 2026-12-27).

- [Plan](traces-and-metrics-plan.md) — goals, acceptance criteria, phases
- [Checklist](traces-and-metrics-checklist.md) — work items, acceptance, gates
- [Decisions](decisions.md) — `D-NN` entries

The first round of this subject, structured logs and request ids, is the kit [`observability`](../observability/README.md).
