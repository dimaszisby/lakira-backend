# ADR-0160 — The original of a metric is its owner's own

- **Status:** Accepted
- **Date:** 2026-12-30
- **Related:** [ADR-0140](./adr-0140-a-metric-that-is-not-the-callers-is-not-found.md), whose rule this applies to one more
  lookup
- **Origin:** issue #550, finding L50 of the audit run of 2026-12-28; the owner chose decision 1 on 2026-12-30

---

## Context

A metric can name another as its original, in `originalMetricId`. The lookup took any metric that was the caller's or marked public,
in any organization. It was meant for templates: find somebody's public metric and make your own from it.

Nothing else of that idea was built. No route lists, reads or copies another person's metric, and no screen lets a user mark one public
or sets an original. What remained let a caller who holds an id learn that the metric exists and is public, and link to it from another
organization. Two records said that it could not.

An edit that sent the stored original back was also refused with 404 once that original had been deleted.

## Decision

1. **An original is one of the caller's own metrics, in the organization they work in.** Any other is answered 404, "Original metric
   not found", as an id that does not exist is.
2. **An original that an update does not change is not looked up.** A form sends every field back, and the original may have been
   deleted since, or be somebody else's from before this rule.
3. **`isPublic` and `originalMetricId` stay in the API.** Templates may be built one day.

## Options considered

- **Keep the lookup and correct the records.** Rejected: it serves no feature, and it is the one place where a metric of another
  organization can be asked about.
- **Refuse every original until templates exist.** Rejected: the frontend's edit form sends the field, so it would have to change first.
- **Remove both fields.** Rejected by the owner, who keeps the idea for later.
- **Share inside one organization only.** Not decided: it is a design of its own, and the rule here does not stand in its way.

## Consequences

- A feature that shares metrics decides who may read one, and changes this rule and ADR-0140's on purpose.
- **A stored `isPublic: true` is not consent.** It is the column's default, and no screen has ever asked. That feature has to ask first.
- A link made before this rule stays. It shows an id, and gives no access to the metric behind it.

## Enforcement

- `__tests__/integration/api/metric-of-a-colleague.test.ts`, "the original of a metric": a colleague's, a stranger's, the caller's own in
  another organization and an unknown one, on a create and on an update; and an unchanged one that was deleted or is somebody else's.
