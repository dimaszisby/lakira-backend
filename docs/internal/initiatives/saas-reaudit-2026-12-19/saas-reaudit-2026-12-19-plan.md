# SaaS re-audit, dated run of 2026-12-19 — Plan

- **Status:** Approved · **Date:** 2026-12-19
- **Appetite:** 5 days; past that, cut reproductions of P3 grounds rather than extend

ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012) refer to
`docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last run" is
`audit-2026-12-16.md` and its kit, `saas-reaudit-2026-12-16`.

## Context and goals

- **Window:** `26c175d..4efe5ca`, 4 commits, 108 files, 31 under `src/`: #419 (the last run's own
  record, not graded), then #427, #428 and #429. They add ADR-0119 to ADR-0121.
- **Evidence commit:** `4efe5ca`, `origin/dev` when the kit was written.
- **Owed:** X62 through K60 (#310), K3 (draft advisory `GHSA-c85h-hc5g-2hcg`), K61 (#420).
- **Carried:** K20 and K21 (#421), #415, Y64 and Y65 (#316), Q40's entity half (#388), the P3 bundles
  #422 to #426, and the open findings no audit has graded: #410, #416, #430.
- **Independence:** this session wrote none of the window and takes no PR body, issue comment, commit
  message, ADR or status note as evidence of what a fix does.

## Acceptance criteria (those of #431, in its order)

- **AC-1** `audit-2026-12-19.md` exists in the last run's shape; `git diff` is empty on every other
  `audit-*.md`, the frozen register and `docs/internal/todos/`. _Why:_ #431; ADR-002; ADR-0085.
- **AC-2** Its header states the window, evidence commit, graders with models and lanes, runtime, and
  that this session wrote none of the window. _Why:_ #431.
- **AC-3** D-01 is in the kit before the first gate or grader runs, and the audit cites it.
  _Why:_ #431; a rule written after the result bends to it.
- **AC-4** X62 has a grader's grade at `path:line` and the reproductions of D-01 item 4;
  closed-confirmed only if both find it closed. _Why:_ #431.
- **AC-5** K3 has a grade and a reproduction: a switch with an access token and no refresh cookie, and
  with another session's cookie. _Why:_ #431.
- **AC-6** K61 has a grade and a reproduction of the last run's four rows, in the production image.
  _Why:_ #431.
- **AC-7** K20, K21, #415, Y64, Y65, Q40's rest and every id in #422 to #426 each have a grade, or are
  listed as not graded with the reason. _Why:_ #431.
- **AC-8** C1 to C6, S1, S2 and X60 each have a grade at `path:line`; C1's is the fork run's.
  _Why:_ #431; ADR-008; ADR-012.
- **AC-9** Every gate runs on Node 24 after a clean `npm ci` and is reported by name with its exit code,
  `contract:local:gate` and `docker:smoke` among them; a skipped gate is reported as skipped.
  _Why:_ #431; ADR-001 criterion 2.
- **AC-10** All 65 scorecard items are regraded, each change traced to a grade; ADR-001 is evaluated
  criterion by criterion; the verdict follows from D-01 alone. _Why:_ the last run's AC-11.
- **AC-11** `FINAL-AUDIT-SUMMARY.md` and the audit paragraph of `CLAUDE.md` state the new verdict and
  next step; the audit `README.md`, `SAAS-BASE-CHECKLIST.md` and `fork-and-rebrand.md` § 5 follow.
  _Why:_ #431; ADR-002.
- **AC-12** A closing or grading comment is drafted for each owed issue, and an issue or advisory for
  each new finding; nothing is filed without the owner's OK. _Why:_ #431.

## Open questions

None.

## Out of scope

Fixing any finding. The frontend. Load testing beyond X62. Billing. Any `.github/` edit. Editing an
earlier audit, the frozen register or a dated todo. Running the production deploy path. Answering #417.
Promoting `dev`: K3's fix needs the frontend to send the refresh cookie first.

## Decisions expected

D-01 to D-03 now. Then one entry at the moment of each: a P1 that arrives, a grade on X62, K3, K61 or
#415 that is not mechanical, a gate failure the rule sends to the owner, a scorecard item that moves,
the verdict.

## Phases

- **0, branch and kit:** the branch, this kit, the owner's approval.
- **1, evidence:** clean install and gates on the host and in Linux; four Opus graders; the main
  thread's reproductions; the fork run; the Appendix B scans; the citation sweep.
- **2, the record:** the dated audit, the live documents, the issue drafts, the handover.

## Risks and trade-offs

- Graders load `CLAUDE.md` and `.claude/rules/`, which describe the fixes. Recorded, not prevented.
- Graders share this session's model; their independence is of context.
- The Docker VM has 6 GB and 4 CPUs, shared with eight containers left running. Timed reproductions
  run alone, with no gate, build or container test beside them.
- New scripts cost time and can be wrong: every timed case has a control, and a run that does not show
  its own precondition (the send in flight, Redis down) is void, not a result.
- Port 55432 and 56379 are free today; if not at Phase 1, spare ports go in the run's own env file.

## Rollback

Not applicable: Markdown only.

## Security and data

Throwaway containers, a scratch env file, a local mail stand-in and a local Sentry listener. The
owner's `.env` files are never read and the owner's stack is never written to.

## References

- [`audit-2026-12-16.md`](../../audits/saas-readiness/audit-2026-12-16.md) and its kit,
  [`saas-reaudit-2026-12-16`](../saas-reaudit-2026-12-16/README.md)
- [`decisions.md`](../../audits/saas-readiness/decisions.md) of the audit folder
- [`FINAL-AUDIT-SUMMARY.md`](../../audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
- Issues #431, #310, #420, #421, #415, #316, #388, #417, #422 to #426, #410, #416, #430
