# ADR-0140 — A metric that is not the caller's is not found

- **Status:** Accepted
- **Date:** 2026-12-25
- **Related:** issue #437 (finding J49 of the dated run of 2026-12-19). Changes the published spec
- **Origin:** the owner chose, on 2026-12-25, 404 on every route over 403 on every route, and approved the rest in the plan
  for #437

> **Status note (2026-12-30).** "`isPublic` shares nothing" was not true of one lookup: a metric marked public could be named as the
> original of anybody's. [ADR-0160](./adr-0160-the-original-of-a-metric-is-its-owners-own.md) closes it (#550 L50).

---

## Context

The rule "only the owner of a metric may use it" was written three times, and the copies disagreed.

| Where                                   | Used by                                                                          | A colleague's metric |
| --------------------------------------- | -------------------------------------------------------------------------------- | -------------------- |
| The repositories' own `WHERE user_id`   | `GET`, `PUT` and `DELETE /metrics/{id}`, the lists, the charts                   | 404                  |
| `MetricAccessSequelize`                 | `POST /metric-logs` and its `/dummy`, the stats, the trends, `POST` of a setting | 403                  |
| `GetMetricDetail`, after the repository | Nothing: the repository had already left the row out                             | 403, unreachable     |

A 403 also says that the id exists. Ids are random UUIDs, so this gave little away, but the same question got two answers.

## Decision

1. **A metric is looked up by its id, its user and its organization together.** One that does not match is not found: 404,
   "Metric not found", the same words as for an id that does not exist.
2. **`MetricAccessSequelize` is the check for a feature that acts on another's metric.** It no longer reads the row first
   and compares the owner after.
3. **The 403 leaves the spec of the five operations that listed it.**

## Options considered

- **403 everywhere.** Each read would first have to find the row without its owner, then compare. That is a second query
  or a wider one on every route, to tell a caller that a metric they can't use exists.
- **Keep both.** The frontend then handles two answers for one case, and a new route has to pick one.

## Consequences

- A client that told a colleague's metric from a missing one by the 403 can no longer do so. The frontend treats both as
  an error, and its generated types change once.
- **`isPublic` shares nothing.** A metric marked public is still not found for anyone but its owner, as before. A feature
  that shares metrics decides who may read one, and changes this rule on purpose.
- A queued dummy-logs job whose metric is not its user's still ends at once: "not found" is one of the answers no retry
  changes.
- A 403 is still the answer where the caller's role, organization or unverified address is what stands in the way.

## Verification

- `__tests__/integration/api/metric-of-a-colleague.test.ts`: eight routes, each answering a colleague's metric in the
  words of an unknown one, and leaving it as it was.
- `__tests__/unit/features/metric/infrastructure/providers/MetricAccessSequelize.test.ts`: the lookup names the owner.
