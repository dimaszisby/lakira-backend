# SaaS re-audit, dated run of 2026-12-16 — Plan

- **Status:** Done
- **Appetite:** 5 days — past that, cut the reproductions of P3 grounds rather than extend
- **Date:** 2026-12-16

ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012) refer to
`docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last run" is
`audit-2026-12-04.md` and its kit, `saas-reaudit-2026-12-04`.

## Context and goals

The last run (#384, evidence `3e71521`) put the base at **GOLD WITH CAVEATS**: ADR-001 passes on
every criterion, and of the nine GOLD conditions eight hold closed. X62 (#310) stayed
open-progressed at P3 on the worker: a job sends inside its transaction and holds the user's rows
for the send, so a password change for that user waited 8.9 s behind a 9 s send. The run also
found three P2s, all reproduced: Q1 (#386, the login lockout can be raced), Z1 (#387, a login
during a password change keeps its session) and Q40 (#388, a category name over 255 characters
answers 500). Each of the four is recorded fixed, and each issue stays open until a dated run
confirms it (ADR-002). No dated run has seen any of these fixes.

This run confirms or refutes them, grades the rest of the window, and decides the verdict under a
rule written before any evidence ([D-01](decisions.md)).

- **Window:** `3e71521..26c175d`, 16 commits, 316 files, 123 of them under `src/`: #385 (the last
  run's own record, not graded), then #393, #394, #395, #397, #398, #400, #401, #402, #405, #406,
  #408, #409, #411, #412, #413 and #414. They add ADR-0108 to ADR-0118.
- **Evidence commit:** `26c175d`, `origin/dev` when the branch was cut.
- **Issues closed in the window:** #317, #318, #319, #320, #372, #373, #374, #378 and #404; #384
  (the last run, not graded). Owed and open: #310, #386, #387, #388.
- **Also in scope:** #415, a lock-order cycle read from the code during a review and never
  reproduced; #417, a `type:decision` issue waiting on the owner.
- **Independence:** the session running this audit wrote none of the window, and takes no PR body,
  issue comment, commit message, ADR or status note as evidence of what a fix does.

## Acceptance criteria

Each criterion is one of #418's, in its order.

- **AC-1** — `audit-2026-12-16.md` exists in the shape of the last run; `git diff` on every other
  `audit-*.md`, the frozen register and `docs/internal/todos/` is empty.
  _Why:_ #418; ADR-002; ADR-0085 makes the register and the todos records.
- **AC-2** — The header states the window and the evidence commit, the graders with their models
  and lanes, the runtime, and that the session running it wrote none of the window.
  _Why:_ #418.
- **AC-3** — D-01 is in this kit before the first gate or grader runs, and the audit cites it.
  _Why:_ #418; a rule written after the result bends to it.
- **AC-4** — X62 carries the queue grader's grade with evidence at `path:line`, and a
  reproduction on a throwaway database and broker of the last run's § 9 case: a reset job sending
  for 9 s while a password change for the same user is timed. D-01 item 4's worker and API-process
  runs are run beside it. X62 is closed-confirmed only if the grader and the reproduction both
  find it closed.
  _Why:_ #418.
- **AC-5** — Q1, Z1 and Q40 each carry a grade and a reproduction: concurrent wrong guesses
  against the lockout; a login and a rotation racing a password change; a category name over 255
  characters.
  _Why:_ #418; #386 to #388 say a dated run confirms the fix.
- **AC-6** — Z20, Z21, Z23 to Z26 (#374) and Z2, Z3, Y11 (#373) each carry a grade.
  _Why:_ #418; those issues marked them for the next run.
- **AC-7** — #415's lock-order finding is reproduced, ruled out, or listed as not graded with the
  reason.
  _Why:_ #418; #415 asks the next dated run to settle it.
- **AC-8** — C1 to C6, S1, S2 and X60 each carry a grade with evidence at `path:line`; C1's grade
  is the fork run's.
  _Why:_ #418; ADR-008, ADR-012.
- **AC-9** — #317, #318, #319, #320, #372, #373, #374, #378 and #404 each have a grade, or are
  listed as not graded with the reason.
  _Why:_ #418.
- **AC-10** — Every gate was run on Node 24 after a clean `npm ci`, `contract:local:gate` among
  them, and is reported by name with its exit code; a skipped gate is reported as skipped.
  _Why:_ #418; ADR-001 criterion 2.
- **AC-11** — All 65 scorecard items are regraded, each change traced to a grader's grade; ADR-001
  is evaluated criterion by criterion; the verdict follows from D-01 and from nothing else.
  _Why:_ the scorecard is the root checklist's content; the last run's AC-11.
- **AC-12** — `FINAL-AUDIT-SUMMARY.md` and the `CLAUDE.md` audit paragraph state the new verdict
  and the next step; the audit folder's `README.md` lists the run; `SAAS-BASE-CHECKLIST.md` and
  `docs/tutorials/fork-and-rebrand.md` § 5 point at it where what they say changes.
  _Why:_ #418; ADR-002; the last run's AC-12.
- **AC-13** — Each issue the run confirms is closed with a comment citing the audit; one it does
  not confirm gets a comment with this run's grade; each new finding gets an issue with its
  labels. Each is filed or commented only with the owner's OK.
  _Why:_ #418; `.claude/rules/workflow.md` § What's next.

## Open questions

None.

## Out of scope

Fixing any finding. The frontend. Load testing beyond X62. Billing, a gap kept on purpose since
#297. Any `.github/` edit. Editing an earlier audit, the frozen register or a dated todo. Running
the production deploy path: `main` has never run it. Answering #417, which is the owner's.

## Decisions expected

- D-01: the verdict rule. D-02: the method. D-03: the records. All three written before any
  evidence.
- D-04 onward, each written when it is taken: any P1 that arrives, any grade on X62, Q1, Z1, Q40
  or #415 that is not mechanical, any gate failure the rule sends to the owner, each scorecard
  item that moves, and any reading put to the owner.

## Phases

### Phase 0 — branch and kit

The branch, cut with `--no-track` from a freshly pulled `dev`, and this kit with D-01 to D-03.
Then the owner's approval, before anything runs.

### Phase 1 — evidence

The newest official Node 24 build, a clean `npm ci` in a fresh clone outside the repository, and
every gate with its exit code, on the host and the six ADR-001 commands again in a Linux container
laid out like CI's integration job. Four graders on Opus at high effort, started after the
install, and a citation sweep on Sonnet at medium. The main thread's reproductions on throwaway
services named `ra16-*`. The fork run on four clones. The Appendix B scans.

### Phase 2 — the record

The dated audit, then the live documents that point at it, then the issue bodies and comments,
which the owner files.

## Risks and trade-offs

- Every grader loads `CLAUDE.md` and `.claude/rules/`, which describe how several findings were
  fixed (D-02). Recorded, not prevented.
- The graders share this session's model. Their independence is of context.
- The Docker VM has about 6 GB, shared with the owner's five containers and three `ra29-*`
  containers, all left running. A Jest worker was killed for memory on the last run; #372, closed
  in the window, says that is fixed. A kill is handled by D-01 items 1 and 11.
- The throwaway Postgres and Redis take the ports `.git/tools/env.sh` names (55432, 56379), which
  nothing listens on today. If something does by Phase 1, the run picks spare ports and writes
  them into its own env file.
- A grader keeps X62 open on a ground no reproduction refutes: the run then ends at GOLD WITH
  CAVEATS again. That is the rule working.
- Past the appetite, P3 reproductions are cut first, each marked _(agent, not run)_.

## Rollback

Not applicable: the branch changes Markdown only.

## Security and data

Every reproduction runs on throwaway containers and a scratch env file written by the main thread
under `.git/saas-reaudit-2026-12-16/`. The owner's `.env` files are never read, and the owner's
Compose stack is never written to. The Sentry capture is a local listener; no personal detail
leaves the machine.

## References

- [`audit-2026-12-04.md`](../../audits/saas-readiness/audit-2026-12-04.md) and its kit,
  [`saas-reaudit-2026-12-04`](../saas-reaudit-2026-12-04/README.md)
- [`decisions.md`](../../audits/saas-readiness/decisions.md) of the audit folder: ADR-001, ADR-002,
  ADR-008, ADR-012
- [`FINAL-AUDIT-SUMMARY.md`](../../audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
- Issues #418, #310, #386, #387, #388, #415, #417
