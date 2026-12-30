# ADR-0157 — An edit locks the row it changes

- **Status:** Accepted
- **Date:** 2026-12-30
- **Related:** the lock of a user's row in [ADR-0125](./adr-0125-an-email-change-carries-its-password-version.md); the one
  connection of a transaction in [ADR-0077](./adr-0077-a-queued-job-holds-one-connection.md); caches cleared after the commit in
  [ADR-0123](./adr-0123-every-cache-call-to-redis-is-bounded-and-never-fails-a-request.md)
- **Origin:** issue #550, finding L41 of the audit run of 2026-12-28; the owner approved it in the plan on 2026-12-30

---

## Context

An edit of a metric, its settings or a log read the row, changed the entity, and wrote every field back. Nothing held the row in
between. Of two edits sent together, the later one wrote back what it had read before the first one saved: both answered 200, and one
was gone. The audit lost 43 of 50 pairs of a display option and a goal. Measured again here, a pair of edits of one log lost 49 of 50.

Writing only what a request changed does not settle it. A settings update is judged by the row as it will be stored (ADR-0133), and a
goal's mark by the goal it was set on (ADR-0159). Two requests that each judge the old row can each pass, and store a contradiction.

## Decision

1. **An edit reads its row with a lock, in the transaction that writes it.** The repository has a `…ForUpdate` read beside the plain
   one. The second edit waits for the first, then starts from what it saved, so both are kept.
2. **`save` requires the transaction,** so an edit that forgets it does not compile.
3. **The lock is `FOR NO KEY UPDATE`, on the edited row alone.** It holds off another edit and a delete. A new log, which only refers to
   its metric, does not wait.
4. **Everything the edit reads meanwhile goes through the same transaction,** and the caches are cleared after it commits.

It covers `UpdateMetric`, `UpdateMetricSettings`, `UpdateDisplayOptions`, `UpdateGoalAchievement` and `UpdateMetricLog`. A category's
update already writes only the fields it was sent, and has no rule across them.

## Options considered

- **Write only the changed fields,** as `UserRepository.save` does. Rejected: the rules above judge the whole row.
- **A version on the row, and a 409 for the edit that comes second.** Rejected: it refuses an edit that disturbs nothing, and every
  client would have to handle it. It would also tell someone that their form is out of date, which this does not.

## Consequences

- When two edits change the same field, the last one still wins, and nobody is told.
- An edit holds its database connection from its first read to its commit, and a second edit of the same row holds one while it waits.
- A row can't be deleted between an edit's write and the read after it any more, which was one of the cases of #424 K44.

## Enforcement

- `__tests__/integration/features/metric/EditsSentTogether.integration.test.ts`: 50 pairs of each kind, none lost, and one edit
  that waits for another that holds the row, which does not depend on timing.
- `__tests__/unit/features/metric/application/UpdateMetric.test.ts` and the use-case tests of metric-settings: every call gets the
  transaction, and the clears come after the commit.
