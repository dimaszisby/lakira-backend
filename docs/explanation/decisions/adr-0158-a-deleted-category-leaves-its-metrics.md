# ADR-0158 — A deleted category leaves its metrics

- **Status:** Accepted
- **Date:** 2026-12-30
- **Related:** the write goes through the metric feature, [ADR-0115](./adr-0115-a-feature-writes-another-features-table-through-its-adapter.md); the lock of a
  metric's row, [ADR-0157](./adr-0157-an-edit-locks-the-row-it-changes.md)
- **Origin:** issue #550, finding L42 of the audit run of 2026-12-28; the owner approved it in the plan on 2026-12-30

---

## Context

`metrics.category_id` is `ON DELETE SET NULL`, and the product requirements said that a deleted category is emptied on its metrics. The
app only marks a category as deleted, so the foreign key never ran. The metric kept the id of a category nobody could see. A form that
sent the metric back whole, as the frontend's does, got a 404, "Category not found", until its user chose another category.

## Decision

1. **Deleting a category empties it on its metrics, in the same transaction.** Metric-category asks for it through its port
   `CategoryMetricsPort`, and the metric feature does it (`CategoryMetricsSequelize`).
2. **It does what the foreign key would:** deleted metrics are emptied too, and `updated_at` stays, since nobody edited the metric.
3. **A metric that is put into a category holds that category until it is stored,** on a create and on an update (`lockCategory`, a
   shared lock). A metric that arrives before the delete is emptied by it, and one that arrives after is refused with the 404.
4. **The category is locked before the metric, everywhere,** so the two never wait for each other.
5. **A migration does the same for the categories deleted before:** `20261230000001-clear-deleted-categories-from-metrics.cjs`.

## Options considered

- **Keep the id, and accept it when it is sent back unchanged.** Rejected: the metric would go on naming a category that is gone, and
  every reader would need to know that.
- **Delete the category's row.** Rejected: a soft delete is what every other thing of a user gets.
- **Refuse to delete a category that has metrics.** Rejected: the frontend and the requirements let it go.

## Consequences

- Which metrics a category held is not kept, so undeleting one by hand would bring it back empty.
- The migration's `down` does nothing. Code from before it reads a metric without a category.
- A category that the previous release deletes while a deploy is under way, after the migration ran, keeps its id on its metrics.
  Choosing another category, or none, on such a metric corrects it.

## Enforcement

- `__tests__/integration/api/metric-category.test.ts`: the metric after the delete, and that it can be saved.
- `__tests__/integration/features/metric/EditsSentTogether.integration.test.ts`: 50 deletes, each at the moment a metric is moved into,
  saved in or created in the category.
- `__tests__/integration/migrations/clear-deleted-categories-from-metrics.test.ts`.
