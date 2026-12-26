# ADR-0110 — A category's name follows one rule from the request to the entity

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related:** issue #388 (finding Q40, graded P2 by the dated run of 2026-12-04,
  `audit-2026-12-04.md` § 6). Same shape as `METRIC_NAME_RULE`, which a metric's name already
  shares between `Metric` and `zMetricName`
- **Origin:** the owner chose the domain's limit of 64 over the column's 255, and to bound color
  and icon at their columns, in the plan for #388 on 2026-12-09

> **Status note (2026-12-25).** Decision 3 now holds in the entity too (#424 K40). `MetricCategoryColor` took hex colors only,
> and `MetricCategoryIcon` cut an icon to two UTF-16 units. Both now take what the request takes, from the same constants: 1 to
> 255 characters, no NUL byte, no format. The owner kept colors without a format when closing #410 on 2026-12-24.

---

## Context

`POST` and `PUT /metric-categories` check the body against `zMetricCategoryName`,
`zMetricCategoryColor` and `zMetricCategoryIcon`, and the use cases write what passes straight
through the repository. The entity and its value objects are not on that path: only the dummy-data
factory reaches them. The schema asked for a non-empty string and nothing more, so:

- a name, color or icon longer than its `VARCHAR(255)` column reached the database and answered 500. The run reproduced a 300-character name;
- a name of three spaces was stored, with 201;
- `MetricCategoryName`'s rule, trimmed and at most 64, applied to nothing a client sent.

## Decision

1. **One rule constant,** `METRIC_CATEGORY_NAME_RULE = { min: 1, max: 64 }` in
   `src/shared/constants/metric-constraints.ts`, read by `zMetricCategoryName` and by
   `MetricCategoryName`, both counting code points (`getUnicodeLength`), so an emoji is one.
2. **The request schema holds the name to it,** as `zMetricName` holds a metric's: it refuses
   control characters and unpaired surrogates, trims, then checks the length. The trimmed value is
   what the use cases receive, so the duplicate check and the unique index (ADR-0106) see the
   name the row stores: `"  Health  "` and `"Health"` are the same name. The spec carries
   `minLength`, `maxLength` and the control-character `pattern`.
3. **Color and icon are bounded by their columns,** 255, and refuse a NUL byte, which Sequelize
   would write as the two characters `\0`. Nothing else about their format changes.

## Options considered

- **Bound the name at the column's 255.** Rejected by the owner: it stops the 500 but leaves the
  domain's 64 applying to nothing, and two limits for one field.
- **Route the writes through the entity** (`MetricCategory.create`, `rename`). Not taken: its value
  objects throw plain errors, which would answer 500, and the color one refuses any value that is
  not a hex code, a format change the owner did not want. The shared constant gives the same
  single rule without moving the write path.

## Consequences

- A write that sets a name of 65 to 255 characters, a whitespace-only name, or a color or icon over
  255 answers 400 on the field, with `Name exceeds length limit`, `Name is required` or the
  field's own message. The frontend caps the name field at 64.
- Rows written before this keep what they hold: names over 64 characters and padded names stay,
  and read and list as before. Sending one back unchanged in a `PUT` now answers 400; a `PUT` that
  leaves the name out is unaffected. The unique index still tells `"Health "` from `"Health"`
  among those old rows; no migration trims them.
- The spec cannot say "trimmed": a name padded past 64 passes once trimmed, and `"   "` meets
  `minLength: 1` yet answers 400. `zMetricName` has the same property.
- Only the schema refuses control characters; the entity, off the HTTP path, checks only the
  length.

## Enforcement

- `__tests__/integration/api/metric-category.test.ts` › the name rule: 300 and 65 characters and
  whitespace answer 400 on create and update; 64 code points with an emoji answer 201; a padded
  name is stored trimmed and then collides; color and icon over 255, or holding a NUL byte,
  answer 400.
- `__tests__/unit/constants/metric-category-rules.test.ts`: the schema and `MetricCategoryName`
  agree at the limit and one over it.

## Links

- `src/shared/constants/metric-constraints.ts`
- `src/constants/zod/zod-rules.ts` (`zMetricCategoryName`, `zMetricCategoryColor`,
  `zMetricCategoryIcon`)
- `src/features/public/metric-category/domain/value-objects/MetricCategoryName.ts`
