# Staging was down for about two weeks because its database expired

**Date noticed:** 2026-12-24
**Restored:** 2026-12-24, 15:10 UTC
**Issue:** #478
**Changed since:** a daily check that opens an issue ([ADR-0135](../../explanation/decisions/adr-0135-staging-is-checked-every-day.md)),
and the recovery steps in [`environments.md` § 5.2](../../reference/environments.md#52-when-staging-stops-working)

## What happened

Staging stopped answering, and every deploy that reached the migration step failed with `Connection terminated
unexpectedly`. No user data was at risk: staging holds synthetic data only. That data, and every staging account, is gone.

## Cause

**Inferred, not confirmed: the free Render Postgres expired.** Only the Render dashboard would confirm it, and it was
not checked before the database was replaced. The dates fit. The database was created on 2026-11-07, and
[Render ends a free one after 30 days](https://render.com/docs/free), which is 2026-12-07. It is the third time: the
database was also replaced on 2026-08-23 and 2026-11-07.

## Timeline (UTC)

| When             | What                                                                                                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-07       | A new free Postgres replaces the last one that expired                                                                                                                                   |
| 2026-12-03 22:07 | The last good deploy, `c7f00e4`                                                                                                                                                          |
| 2026-12-07       | The database is 30 days old (the inferred start)                                                                                                                                         |
| 2026-12-10 06:57 | The first deploy to fail at its migration ([run](https://github.com/dimaszisby/lakira-backend/actions/runs/48491002486)). The run of 2026-12-09 had failed earlier, in the contract gate |
| 2026-12-11       | The second ([run](https://github.com/dimaszisby/lakira-backend/actions/runs/48750531663))                                                                                                |
| 2026-12-22       | The third ([run](https://github.com/dimaszisby/lakira-backend/actions/runs/51110576936))                                                                                                 |
| 2026-12-24 12:54 | The fourth, for `400a3fb` ([run](https://github.com/dimaszisby/lakira-backend/actions/runs/51588314388)). The outage is noticed that afternoon                                           |
| 2026-12-24 14:47 | With a new database set on the web service, a deploy that Render started, not CI, goes live. `/health` and `/ready` answer 200, and a sign-in answers 500: no tables                     |
| 2026-12-24 14:54 | `STAGING_DATABASE_URL` is updated and the failed job re-run. It migrates and deploys. The smoke suite fails at its sign-in with 401: a new database has no smoke account                 |
| 2026-12-24 15:10 | A new smoke account is made, its secrets are updated, and the re-run passes all 11 checks                                                                                                |

## Why it lasted two weeks

- **Nothing looked at staging between deploys.** The smoke suite runs only after one.
- **A failed staging deploy is easy to miss.** It fails after the promotion is merged, on a branch nobody works on. Four
  of them went unnoticed.

## Why the recovery took three tries

- **The probes do not show a missing schema.** `/ready` checks that the database answers, not that it holds tables.
- **A deploy that Render starts skips the migration.** Only CI runs it (ADR-0090).
- **The recovery steps stopped at the database.** They did not say that the smoke account goes with it.

## What changed

- `staging-check.yml` signs in to staging every day. While that fails, an issue is open, ranked to come first.
- `environments.md` § 5.2 has the whole recovery, and what each failure means.

## What did not change

**It will expire again.** The new database is free too, and was made on 2026-12-24, so it ends around **2027-01-23**.
The check says so within a day; it does not prevent it. A paid instance would, and that is the owner's choice.
