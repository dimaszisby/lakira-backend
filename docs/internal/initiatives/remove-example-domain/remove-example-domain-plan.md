# Remove the example app from a fork with one command — Plan

- **Status:** Approved
- **Appetite:** 2 days — past that, cut scope rather than extend
- **Date:** 2026-12-30

## Context and goals

Lakira is copied as the base of the next app. Metrics, logs, categories and charts are only an example, and the fork tutorial
told a fork to remove them by hand. The 2026-12-28 audit found that this leaves 11 failing unit tests (L45, P2). It ran two test
files: about 30 more test files and scripts of the base did not compile without the example, others called routes that were gone,
and the smoke test that runs after each deploy created a metric.

When this lands, a fork removes the example with `node scripts/remove-example-domain.mjs`, and what is left passes every gate.

## Acceptance criteria

- **AC-1** — On a renamed fork, the command succeeds, and lint, format, typecheck, the API description check, build, migrations,
  both test suites with their coverage limits, and the contract check pass.
  _Why:_ L45.
- **AC-2** — Nothing of the example is left in the code, the API description or a migrated database, apart from what
  "Out of scope" names.
  _Why:_ half a removal is what the tutorial already gave.
- **AC-3** — GitHub checks AC-1 on every pull request into `dev`.
  _Why:_ the manual list went stale without anyone seeing it.
- **AC-4** — It refuses a project that is not renamed or has uncommitted changes, with nothing changed, and a second run is
  harmless.
  _Why:_ it deletes about 270 files.
- **AC-5** — Lakira itself is unchanged: the API description is byte for byte the same, and no base check is lost.
  _Why:_ the tests change most, and they are what the base is worth.
- **AC-6** — The tutorial's step 4 is this command plus a short list of what a fork writes itself.
  _Why:_ the owner chose one command over a longer list.

## Open questions

None.

## Out of scope

- The ten smaller findings of #550.
- Adding a domain of one's own. The `new-feature` skill does that.
- The analytics rate limiter and the example's settings (`RATE_LIMIT_ANALYTICS_MAX`, `ENABLE_DUMMY_ENDPOINTS`,
  `VIZ_DASH_MAX_METRICS`, `VIZ_MAX_BUCKETS`, `DEFAULT_TZ`): harmless when unused, and the tutorial names them (D-03).
- Documents that use metrics as their example, and the names a comment or a test's sample text borrows from it (D-02).

## Decisions expected

- How the script knows what is the example's, in a file it shares with the base.
- What a base test may use of the example.
- Where the proof runs, and whether it blocks a merge.

## Phases

### Phase 0 — the script and the app

The script, its list of files, and the comments in the app, the scripts, the settings and the contract and smoke tests.

### Phase 1 — the base's tests

Each file by one rule (D-02), then the frozen lists of `architecture.test.ts`.

### Phase 2 — keeping it true

A unit test that names a broken pair of comments, a missing file and a base file that imports the example. A second job in
`fork-smoke.yml` that runs the command on a real fork.

### Phase 3 — the documents

ADR-0156, the tutorial, the pipeline reference, the base checklist and the testing rule.

## Risks and trade-offs

- A test switched to something of the base could be weaker. The code behind each one is broken once, and the test must fail.
- New example code in a shared file needs the two comments. The unit test and the fork job fail if someone forgets.

## Rollback

Code: reverting the pull request is enough. No migration of Lakira's own is added, and nothing is written to a database.

## References

- [ADR-0156](../../../explanation/decisions/adr-0156-one-command-removes-the-example-from-a-fork.md)
- [ADR-0128](../../../explanation/decisions/adr-0128-a-fork-drops-the-example-domain-with-a-migration.md)
