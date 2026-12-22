# SaaS re-audit, dated run of 2026-12-22 — Plan

- **Status:** Approved · **Date:** 2026-12-22
- **Appetite:** 5 days; past that, cut reproductions of P3 grounds rather than extend

ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012) refer to
`docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last run" is
`audit-2026-12-19.md` and its kit, `saas-reaudit-2026-12-19`.

## Context and goals

- **Window:** `4efe5ca..a97307b`, 4 commits: #432 (the last run's own record, not graded), then
  #439, #440 and #441. They add ADR-0122 and ADR-0123.
- **Evidence commit:** `a97307b`, `origin/dev` when the kit was written.
- **Owed:** #430 (fixed in #439); J60, J61, J63 and J64 (#433), J62 with J44 (#434), fixed in #440;
  #375's architecture P3s and Q40's entity half (#388), in #441. None has been graded.
- **Already closed:** #430, #433, #434 and #375 were closed on 2026-12-21 and 2026-12-22, before any
  dated run. This run grades them as if open; D-03 says what it drafts for each.
- **Carried:** the last run's § 9 items 4 to 7: #417, Y64 (#316), J20, and the P3 bundles; J1 and J2
  through their private advisories.
- **Independence:** this session wrote none of the window and takes no PR body, issue comment, commit
  message, ADR or status note as evidence of what a fix does.

## Acceptance criteria (those of #442, in its order)

- **AC-1** `audit-2026-12-22.md` exists in the last run's shape; `git diff` is empty on every other
  `audit-*.md`, the frozen register and `docs/internal/todos/`. _Why:_ #442; ADR-002; ADR-0085.
- **AC-2** Its header states the window, evidence commit, graders with models and lanes, runtime, and
  that this session wrote none of the window. _Why:_ #442.
- **AC-3** D-01 is in the kit before the first gate or grader runs, and the audit cites it.
  _Why:_ #442; a rule written after the result bends to it.
- **AC-4** J60 and J61 each have a grader's grade at `path:line` and the reproduction of D-01 item 4;
  closed-confirmed only if both find it closed. _Why:_ #442.
- **AC-5** J62 has the same, in both refusing states. _Why:_ #442.
- **AC-6** J63 has the same. _Why:_ #442.
- **AC-7** J64 has the same. _Why:_ #442.
- **AC-8** #430 has the same. _Why:_ #442.
- **AC-9** #375's items (Z41 to Z45, the naming split, X46's rest) and Q40's entity half (#388) each
  have a grade, by reading and by a lint or test reproduction. _Why:_ #442.
- **AC-10** #417, Y64 (#316), J20 and the P3 bundles each have a grade, or are listed as not graded
  with the reason. _Why:_ #442; the last run's § 9 items 4 to 7.
- **AC-11** J1 and J2 are graded through their advisories; no public file holds their detail.
  _Why:_ #442; the last run's D-06.
- **AC-12** C1 to C6, S1, S2, X60 and X62 each have a grade at `path:line`; C1's is the fork run's.
  _Why:_ #442; ADR-008; ADR-012. X62 is a GOLD condition that #442's list leaves out.
- **AC-13** Every gate runs on Node 24 after a clean `npm ci` and is reported by name with its exit
  code, `contract:local:gate` and `docker:smoke` among them; a skipped gate is reported as skipped.
  _Why:_ #442; ADR-001 criterion 2.
- **AC-14** All 65 scorecard items are regraded, each change traced to a grade; ADR-001 is evaluated
  criterion by criterion; the verdict follows from D-01 alone. _Why:_ the last run's AC-10.
- **AC-15** `FINAL-AUDIT-SUMMARY.md` and the audit paragraph of `CLAUDE.md` state the verdict and next
  step; the audit `README.md`, `SAAS-BASE-CHECKLIST.md` and `fork-and-rebrand.md` § 5 follow.
  _Why:_ #442; ADR-002.
- **AC-16** A comment, a reopen or a closing comment is drafted for each issue the run grades, and an
  issue or advisory for each new finding; nothing is filed without the owner's OK. _Why:_ #442; D-03.

## Open questions

None.

## Out of scope

Fixing any finding. The frontend. Load testing beyond D-01's bars. Billing. Any `.github/` edit.
Editing an earlier audit, the frozen register or a dated todo. Running the production deploy path.
Answering #417. Promoting `dev` (#407): K3's fix needs the frontend to send the refresh cookie first.
Publishing an advisory.

## Decisions expected

D-01 to D-03 now. Then one entry at the moment of each: a P1 that arrives, a grade on J60 to J64,
#430 or an architecture item that is not mechanical, a gate failure the rule sends to the owner, a
scorecard item that moves, the verdict.

## Phases

- **0, branch and kit:** the branch, this kit, the owner's approval.
- **1, evidence:** clean install and gates on the host and in Linux; four Opus graders; the main
  thread's reproductions; the fork run; the Appendix B scans; the citation sweep.
- **2, the record:** the dated audit, the live documents, the issue drafts, the handover.

## Risks and trade-offs

- Graders load `CLAUDE.md` and `.claude/rules/`, and `security.md` describes ADR-0123's cache deadline.
  Recorded, not prevented.
- Graders share this session's model; their independence is of context.
- The Docker VM is shared with the owner's containers. Timed reproductions run alone, with no gate,
  build or container test beside them.
- New scripts cost time and can be wrong: every timed case has a control, and a run that does not show
  its own precondition (Redis paused, the client given up, the send in flight) is void, not a result.
- A usage limit cut the last run off once: every grader writes its report to disk as it goes.

## Rollback

Not applicable: Markdown only.

## Security and data

Throwaway containers on loopback ports below 49152 (42432, 42379, 42672 and 42673, 42025; added during the run: 42433 for Postgres over TLS, 42080 for
the mail catcher's API, 42081 for the slow mail stand-in, 42500 and 42501 for the app and the worker,
42400 for the contract server, 42532, 42579 and 42572 for the fork's services), a scratch
env file, a local mail stand-in. The owner's `.env` files are never read; the owner's containers and
`ra29-*` are never touched. J1 and J2's claims stay in `.git/`.

## References

- [`audit-2026-12-19.md`](../../audits/saas-readiness/audit-2026-12-19.md) and its kit,
  [`saas-reaudit-2026-12-19`](../saas-reaudit-2026-12-19/README.md)
- [`decisions.md`](../../audits/saas-readiness/decisions.md) of the audit folder
- [`FINAL-AUDIT-SUMMARY.md`](../../audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
- Issues #442, #430, #433, #434, #375, #388, #417, #316, #435 to #438
