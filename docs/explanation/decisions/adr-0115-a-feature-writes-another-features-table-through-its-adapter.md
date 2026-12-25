# ADR-0115 — A feature writes another feature's table only through that feature's adapter

- **Status:** Accepted
- **Date:** 2026-12-14
- **Related:** issue #320 (findings Y44, Y45 and Y47 of the dated run of 2026-11-14). Extends
  [ADR-0023](./adr-0023-cross-feature-metric-access-provider.md) (a port belongs to the
  feature that consumes it) and [ADR-0056](./adr-0056-one-wiring-per-feature-for-every-entry-point.md) (the
  wiring lives in `src/composition/`). Sits beside the frozen association imports of
  [ADR-0044](./adr-0044-feature-boundaries-and-their-frozen-exceptions.md).
- **Origin:** the plan of #320 PR 1, approved by the owner on 2026-12-14

> **Status note (2026-12-25).** The dummy-metric generator uses this adapter too (#424 K42). It wrote no settings row, so its
> metrics were missing from the dashboard. `createDefaults` writes a batch's rows in one statement.

> **Status note (2026-12-25).** Decisions 2 and 3 cover raw SQL too (#426, the rest of Y45), which reaches any table with no
> import and no use of the registry. `architecture.test.ts` reads the SQL in the strings of `src/features` and takes a table's
> owner from its model's `tableName`. A write to another feature's table fails: there is none. A read is frozen by file, in
> `FROZEN_SQL_READS`: seven, in five files, for the charts and the counts per metric and per category. A table's name is
> written out in the SQL, since the check cannot read one from a variable, and `sequelize.model("…")` and `getQueryInterface()`
> are refused. Not read, and kept so: a write through a row already held (`row.update(…)`), since the text of the file does not
> say whose row it is.

---

## Context

Every Sequelize model is registered in one place, `src/infrastructure/db/models.ts`, and any
repository can reach any of them as `models.<Name>`. That needs no import of the other feature.
The boundary rules all read imports, so this path went unseen:

- **Y44.** The metric feature created each new metric's settings row itself, in
  `MetricSettingsPortSequelize`, with `models.MetricSettings.create`. It used defaults of its own,
  which had drifted from the settings feature's: `alertThresholds: 80` with alerts off. The
  settings entity never produces that state, because it clears the threshold when alerts go off.
- **Y45.** `architecture.test.ts` freezes the 11 cross-feature model imports, which are
  associations. It did not count uses through the registry at all.
- **Y47.** The test that refuses two features depending on each other read aliased imports
  only. A relative import into another feature's `public.ts` made no edge.

## Decision

1. **A feature writes another feature's table only through that feature's adapter.** The
   writing feature declares the port it needs in its own `application/ports/` (ADR-0023). The
   owning feature provides the adapter from its `public.ts`. `src/composition/` hands one to
   the other through the factory's `deps` (ADR-0056). A new metric's settings row is now written
   by metric-settings' `DefaultMetricSettingsSequelize`, from `defaultMetricSettings`, the one
   default that `CreateMetricSettings` also starts from, inside the metric's own transaction.
2. **A write through the registry to another feature's model fails the unit gate.** The writes
   checked are `create`, `bulkCreate`, `update`, `upsert`, `destroy`, `restore`, `increment`,
   `decrement` and `truncate`. Which feature owns a model comes from the `modelName` in its
   feature's models directory.
3. **A read through the registry is frozen by the file that makes it.** This covers a join, a
   count and a `findOne`. Ten files read another feature's table today; they are listed in
   `architecture.test.ts`. A new one changes the list in the pull request that adds it, and the
   pull request says why. A model no feature owns, `ProcessedMessage`, is shared infrastructure
   and is not counted.
4. **The pair checks read relative imports too.** An import into another feature, aliased or
   relative, is an edge between the two features.

## Options considered

- **Freeze the reads by feature pair, not by file.** This was the first version, and it failed
  its own test. Metric already reads `MetricSettings` for its list query, so the pair
  `metric -> MetricSettings` was on the list, and putting the old write back passed. By file, a new
  file that reaches another feature's table is seen.
- **Refuse every cross-feature use of the registry, reads included.** That would need a port for
  each join, and the list queries join categories, settings and logs into one SQL statement on
  purpose. Replacing those joins with port calls trades one query for several. That is the
  ID-only-references initiative ADR-0044 names, not this finding's fix.
- **Have the metric feature take metric-settings' use case instead of an adapter.**
  `CreateMetricSettings` checks the caller owns the metric and that no row exists, and it clears
  caches. A metric being created in the same transaction needs none of that, and the use case
  takes no transaction.

## Consequences

- `buildMetricFeature` takes `deps` first, `{ settings }`, like metric-log and metric-settings.
  A test that builds the metric feature passes the port.
- A new metric's settings read `alertThresholds: null` where they read `80`, with alerts off
  either way. The field was already nullable in the API's schema, so the shape a client parses is
  the same; a client that showed the stored 80 as a prefill now sees no value for a new metric.
- Settings rows written before this change keep `alertThresholds: 80` with alerts off. The owner
  chose not to backfill them (#320). The entity does not check a row it reads, and the next save
  with alerts off writes `null`.
- A model added to another feature's join shows up in the pull request that adds it, as a change
  to `FROZEN_REGISTRY_READS`.
