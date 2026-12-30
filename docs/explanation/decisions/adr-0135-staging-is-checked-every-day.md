# ADR-0135 — Staging is checked every day, and a failure opens an issue

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:** issue #478. Runs the suite of [ADR-0095](./adr-0095-the-deploy-smoke-logs-in-as-a-dedicated-account.md) on
  a schedule, against what [ADR-0090](./adr-0090-ci-is-the-only-path-that-deploys-staging.md) deployed
- **Origin:** the staging outage noticed on 2026-12-24. The owner chose the issue over a failed run alone that day, and
  approved the rest with the plan

> **Status note (2026-12-30, #551).** Decision 2 is about the test of staging, not the whole job. A checkout or an install
> that failed used to open "Staging is not working" too, although staging had not been asked anything. The report now reads
> how the smoke step ended:
>
> - **It failed,** or ran for more than 10 minutes: "Staging is not working", as before, a real failure during a drill
>   included.
> - **It never ran:** "The daily staging check could not run", labelled `tier:4` and `sev:P2`. It still opens an issue, since
>   nobody is watching staging meanwhile, and a red run alone goes unnoticed. It leaves an open outage open.
>
> The next check that passes closes both.

---

## Context

Staging's free database expired in December 2026, and nothing said so for about two weeks. The smoke suite ran only
after a deploy. Four deploys failed in that time, each a red run on a branch nobody works on, and none was noticed. It
was the third expiry, and the replacement is free too, so there will be a fourth.

`/health` and `/ready` would not have been enough to watch. Both answered 200 on the new database before it had a table,
while a sign-in answered 500.

## Decision

1. **`staging-check.yml` runs the smoke suite against staging once a day,** and by hand. It checks out the `staging`
   branch, so the suite matches what is deployed, and expects that branch's newest commit to be the one running. A
   promotion that never deployed fails it too.
2. **A failed check opens an issue, and a passing one closes it.** There is one at a time, labelled `type:bug`, `tier:2`,
   `sev:P1` and `state:ready`, so "what's next" returns it first. `scripts/github/staging-alert.ts` decides, and counts
   only issues that GitHub Actions opened: the repository is public, and anyone can copy a title.
3. **The job that writes the issue is not the job that signs in.** The first holds `issues: write` and no staging secret;
   the second holds the secrets and can write nothing.
4. **It can be made to fail on purpose.** A run started with `drill` opens an issue marked as a drill, so the alert can be
   tried while staging is healthy.
5. **It runs only in the repository it names.** `bootstrap-fork.sh` renames the repository but not its owner, so a fork's
   check stays off, rather than failing every day, until the owner is changed.

## Options considered

- **A failed run alone:** GitHub sends at most an email, to whoever last edited the schedule. The four failed deploys
  were failed runs.
- **Make `/ready` fail without a schema:** it would have caught the empty database, not the expired one, since nobody
  was asking. The sign-in covers both.
- **An outside uptime service:** another account to keep, and a probe that only asks for a page misses the empty database.
- **Warn before the expiry:** Render already emails about it, and a date kept here is wrong as soon as someone replaces
  the database and forgets the date.
- **Share the staging deploy's concurrency group,** so that the check waits for a deploy: GitHub keeps one waiting run per
  group and drops the older, so a check could cancel a waiting deploy.

## Consequences

- An outage is known within a day of its start, unless GitHub skips a scheduled run, which it may when it is busy.
- A deploy in progress at 20:17 UTC fails the check for that day. None of the last 25 staging deploys ran near that hour.
  The next passing check closes the issue, and one can be started by hand.
- GitHub turns off the schedules of a public repository after 60 days without activity in it, and says so by email.
- Each run leaves one soft-deleted metric on the smoke account, as every smoke does.
- A third place reads the staging smoke account's password (ADR-0095).
