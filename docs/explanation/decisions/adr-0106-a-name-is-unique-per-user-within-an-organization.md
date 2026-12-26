# ADR-0106 — A metric's or a category's name is unique per user within an organization

- **Status:** Accepted
- **Date:** 2026-12-02
- **Related:** issue #369 (finding Z40, graded P2 by the dated run of 2026-11-29;
  `audit-2026-11-29.md` § 6). Same shape as
  [ADR-0064](./adr-0064-a-pending-invite-is-unique-per-organization-and-email.md), which keys a
  pending invite on its organization
- **Origin:** the plan for #369, approved by the owner on 2026-12-02

> **Status note (2026-12-25).** Decision 4 now holds for every comparison of names (#437 J46). The metric check lower-cases
> in Postgres too, and a rename is checked whenever the name changes at all: the query leaves out the row being renamed, so
> no use case decides in JavaScript which names are the same. The name sort had the same mismatch and it was worse: the page
> cursor carried JavaScript's lower case, so a list sorted by `-name` never got past a name such as "ΣΑΣ". The cursor now
> carries what Postgres sorted by.

---

## Context

The unique indexes on metric and category names were created on 2025-12-17, before organizations
existed: `uq_metrics_user_name` and `uq_metric_categories_user_name`, each on
`(user_id, lower(name)) WHERE deleted_at IS NULL`. Organizations came in May 2026 and gave every
domain row an `organization_id`, but the two indexes kept their key.

Every use case scopes a name by user and organization: `CreateMetric`, `UpdateMetric`,
`CreateCategory` and `UpdateCategory` check `existsByName(userId, organizationId, name)`, and each
member lists only their own metrics and categories within the organization they are signed in to.
So the index refused what the application allowed. A member of two organizations who used a name in
one got 409 "Duplicate value" creating it in the other: the `UniqueConstraintError`, mapped by
`errorHandler`, not the use case's own message. The dated run reproduced it, and it moved
"Multi-tenancy readiness" to Partial.

The category check had a second gap. It compared the exact name, while the index compares it
lower-cased, so "planning" next to "Planning" passed the check and was refused by the index, again
as "Duplicate value".

## Decision

1. **The key is `(organization_id, user_id, lower(name)) WHERE deleted_at IS NULL`,** on both
   tables, as `uq_metrics_org_user_name` and `uq_metric_categories_org_user_name`. The index now
   says what the use cases already check: a name is unique per user within an organization, case
   ignored, and a soft-deleted row frees it.
2. **One migration swaps the indexes in one transaction**
   (`20261202000001-names-unique-per-organization.cjs`): it builds both new indexes, then drops
   both old ones. A `DROP INDEX` locks its table against reads too until the commit, so the drops
   go last. It checks nothing first: data unique on the old key is unique on the wider one. The two
   migrations of 2025-12-17 are not edited.
3. **Its `down` refuses rather than fails halfway.** Data written under the new key can hold one
   user's name in two organizations, which the old key forbids. `down` counts those groups first,
   and if there are any it logs the count and throws, changing nothing.
4. **The category check compares `lower(name)` with `lower()` of the name, both in Postgres,** the
   function the index uses; JavaScript's `toLowerCase()` differs from it on some letters (a closing
   sigma, a dotted I). `UpdateCategory` skips the check when a rename changes only the case, as
   `UpdateMetric` does. A duplicate is then refused by the use case, with "Category already exists"
   on create and "Metric Category name already exists" on update, and the index is left to catch
   only a race. The metric check is unchanged: it trims the name and lower-cases it in JavaScript,
   which matches the index for every name the metric schema and entity store, since both trim; a
   row written another way with surrounding spaces, or a name the two `lower` functions disagree
   on, falls through to the index's "Duplicate value".

## Options considered

- **Unique per organization, across its members.** Two members could not then each have a metric
  called "Steps". Rejected: every read and check scopes a name to its user, so the index would
  refuse what the application allows, the same mismatch this record removes. Making names shared
  within an organization is a product decision, and would change the use cases first.
- **`CREATE INDEX CONCURRENTLY`,** as the 2025 migrations did. It cannot run in a transaction, so
  the swap would either leave a moment with no uniqueness, or leave an invalid index if it failed
  partway. Rejected: the transaction holds writes on the two tables from each build until the
  commit, and reads only through the two drops at the end, and a fork's tables are small. A fork with large tables can build the new indexes concurrently by hand
  before migrating; the migration's `CREATE` would then need `IF NOT EXISTS`, which it leaves out
  so a half-built index is not taken for a finished one.
- **Fix the check only.** Rejected: the index is what refused the request.

## Consequences

- A member of several organizations can use one name in each. Within one organization, a second
  metric or category with a name the user already has, in any case, is refused with the use case's 409.
- The new index leads with `organization_id`. Lists filter on user and organization together, so
  it serves the name sort as the old one did.
- Rolling back past this migration requires renaming or deleting the cross-organization duplicates
  first; `down` names how many there are.
- `docs/reference/database-schema.md` and `docs/explanation/product-requirements.md` state the new
  key.

## Links

- `src/migrations/20261202000001-names-unique-per-organization.cjs`
- `src/features/public/metric-category/infrastructure/persistence/repositories/MetricCategoryRepoSequelize.ts`
  (`existsByName`); `src/features/public/metric-category/application/use-cases/UpdateCategory.ts`
- `__tests__/integration/api/names-unique-per-organization.test.ts`
- `__tests__/unit/features/metric-category/application/UpdateCategory.test.ts`,
  `__tests__/unit/features/metric-category/infrastructure/persistence/MetricCategoryRepoSequelize.test.ts`
