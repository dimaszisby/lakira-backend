# Remove the example app from a fork with one command — Decisions

## D-01 — One list of files, and two comments around the example's lines in a shared file

Promoted to the architecture decision registry as
**[ADR-0156](../../../explanation/decisions/adr-0156-one-command-removes-the-example-from-a-fork.md)**.
That file is authoritative; this entry is a pointer.

## D-02 — A base test uses something of the base; what tests the example is marked

- **Status:** Accepted
- **Date:** 2026-12-30

**Context.** About 40 test files of the base used the example. Some test the example inside a base file. Others only needed a
queue, a route or a row, and took the example's.
**Decision.** A test that only borrows the example is switched to something of the base: the five queue tests now use an email queue,
and the telemetry test asks for an organization's members. A part that tests the example is marked, and leaves with it. A file that
tests nothing else is on the script's list. **A name in a comment or in sample text is not a use:** `"@/features/metric/x.js"` given
to the linter as text, or `/api/v1/metrics` in an event given to the Sentry scrubber, stays.
**Options considered.** Marking all of it: rejected, the base would lose the queue, telemetry and refusal tests in every fork.
Renaming all sample text: rejected, about 200 lines that change nothing a test proves.
**Consequences.** `grep -ri metric` in a fork still finds words. No code, route, table or type is behind them.

## D-03 — The analytics limiter and the example's settings stay

- **Status:** Accepted
- **Date:** 2026-12-30

**Context.** `analyticsRateLimiter` and five settings are the example's, and stand in the rate limiter's and the environment schema's
own files, their tests and their reference pages.
**Decision.** They stay in a fork, and the tutorial names them.
**Options considered.** Marking them too: rejected, `configuration.md` and `render.yaml`-style documents would need markers as well,
to remove settings that do nothing when unused.
**Consequences.** A fork deletes them by hand if it wants to.

## D-04 — The proof is a second job of `fork-smoke.yml`, not a required check

- **Status:** Accepted
- **Date:** 2026-12-30

**Context.** The existing job proves a fresh fork. This one proves a fork after the command.
**Decision.** A job of its own beside it, so a pull request waits for the longer of the two and not for their sum. Like that job, it is
not required.
**Options considered.** More steps in the existing job: rejected, about twice as long, and a failure would not say which half broke.
**Consequences.** One more runner for each pull request into `dev`.

## D-05 — The script stays in the fork

- **Status:** Accepted
- **Date:** 2026-12-30

**Context.** A fork keeps `fork-smoke.yml`, which runs the command.
**Decision.** The script removes everything of the example but itself. A second run says there is nothing left and exits 0, so the fork's
own CI passes.
**Options considered.** Deleting the script and the job in the fork: rejected, a script that edits a workflow is the kind of edit by
pattern ADR-0156 avoids.
**Consequences.** One small file more in a fork, and it may delete it with the job.

## D-06 — The helpers only the example uses stay

- **Status:** Accepted
- **Date:** 2026-12-30

**Context.** With the example gone, no code of the base imports the cache helpers (`src/shared/cache/keys.ts`, `logging.ts`,
`src/shared/middleware/cache.ts`), nor some rules for query values, dates, text and list cursors.
**Decision.** They stay, with their tests. They are what a fork's first feature is built with, and nothing in them names the example.
**Options considered.** Removing them: rejected, a fork would write them again, without the fixes they carry.
**Consequences.** A fork has a few exports that nothing uses until its first feature.
