# SaaS re-audit, dated run of 2026-11-29 — Plan

- **Status:** Done
- **Appetite:** 4 days — past that, cut the reproductions of P3 grounds rather than extend
- **Date:** 2026-11-29

ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012) refer to
`docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last run" is
`audit-2026-11-14.md` and its kit, `saas-reaudit-2026-11-14`.

## Context and goals

The last run (#299, evidence `6a0eb2a`) put the base at **NOT FORK-READY**: ADR-001 criterion 3
fails on category 1, at 67%, on Y6 (#308, a password reset or change revokes no session) and Y7
(#309, the email changes on a bearer token alone and stays verified). X62 (#310) was narrowed to a
P3 and still gates GOLD. All three are recorded fixed, as are the run's other P2 findings: Y11
(#311), Y61 (#312), Y62 (#313), Y20 (#314) and Y22 (#315). Y64 (#316) waits on the owner.

This run confirms or refutes those fixes, grades the rest of the window, and decides the verdict
under a rule written before any evidence ([D-01](decisions.md)).

- **Window:** `6a0eb2a..7b77763`, 15 commits, 207 files, 73 of them under `src/`, ADR-0097 to
  ADR-0104: #300, #302, #303, #305, #347 (the last run's own record, not graded), #350, #353, #354,
  #356, #357, #358, #360, #361, #362 and #366.
- **Evidence commit:** `7b77763`, `origin/dev` when the branch was cut.
- **Issues closed in the window:** #262, #276, #243, #252, #253, #351, #311, #312, #313, #314, #315
  and #364; #299 (the last run, not graded); #321 to #346 (duplicates of #308 to #320, not graded).
- **Independence:** the session running this audit wrote none of the window.

## Acceptance criteria

- **AC-1** — `audit-2026-11-29.md` exists in the shape of the last run; `git diff` on every other
  `audit-*.md`, the frozen register and `docs/internal/todos/` is empty.
  _Why:_ ADR-002; ADR-0085 makes the register and the todos records.
- **AC-2** — The header states the window, the evidence commit, the graders with their models and
  lanes, the runtime, and whether this session wrote any of the window.
  _Why:_ #363.
- **AC-3** — D-01 is in the kit before the first gate or grader, and the audit cites it.
  _Why:_ a rule written after the result bends to it.
- **AC-4** — Y6, Y7 and X62 each carry a grader's grade, evidence at `path:line` and a
  reproduction with the numbers observed; X62's runs on a throwaway broker and database.
  _Why:_ D-01 item 4.
- **AC-5** — Y11, Y20, Y22, Y61, Y62 and #364 each carry a grade and a reproduction; Y64 is graded
  by reading or listed as not graded, with the reason.
  _Why:_ #363; the last run's issues each say a dated run confirms the fix.
- **AC-6** — C1 to C6, S1 and S2 each carry a grade (C1 the fork run's) with evidence at
  `path:line`.
  _Why:_ ADR-008, ADR-012.
- **AC-7** — Every issue closed in the window has a grade, or is listed as not graded with the
  reason.
  _Why:_ #363.
- **AC-8** — Every gate was run on Node 24 after a clean `npm ci`, reported by name with its exit
  code; a skipped gate is reported as skipped.
  _Why:_ ADR-001 criterion 2.
- **AC-9** — All 65 scorecard items are regraded, each change traced to a grader's grade; ADR-001
  is evaluated criterion by criterion; the verdict follows from D-01 and from nothing else.
  _Why:_ the scorecard is the root checklist's content.
- **AC-10** — `FINAL-AUDIT-SUMMARY.md`, the audit folder's `README.md`, `SAAS-BASE-CHECKLIST.md`,
  the `CLAUDE.md` audit paragraph and `docs/tutorials/fork-and-rebrand.md` § 5 point at the new
  run; #308 to #310 are closed only if confirmed; every new finding, P0 to P3, has an issue draft
  with its labels, filed with the owner's OK, and one a later run must confirm says so.
  _Why:_ ADR-002; `.claude/rules/workflow.md` § What's next.

## Open questions

None.

## Out of scope

Fixing any finding. The frontend. Load testing beyond X62. Billing, a gap kept on purpose since
#297. Any `.github/` edit. Editing an earlier audit, the frozen register or a dated todo. Running
the production deploy path: `main` has never run it, so Y64 is graded by reading.

## Decisions expected

- D-01: the verdict rule. D-02: the method. D-03: the records. All three written before any
  evidence.
- D-04 onward, each written when it is taken: any P1 that arrives, any grade on Y6, Y7 or X62 that
  is not mechanical, each scorecard item that moves, any reading put to the owner.

## Phases

### Phase 0 — branch and kit

The branch, cut with `--no-track` from a freshly pulled `dev`, and this kit with D-01 to D-03.

### Phase 1 — evidence

The newest Node 24 build, a clean `npm ci`, and every gate with its exit code, on the host and the
six ADR-001 commands again in a Linux container. Four graders on Opus, started after the install.
The main thread's reproductions on throwaway services published below port 49152, so the owner's
Compose stack on the default ports is never touched. The fork run on four clones. The Appendix B
scans.

### Phase 2 — the record

The dated audit, then the live documents that point at it, then an issue body for each new
finding and a confirmation for each of #308 to #310 that closes, which the owner files.

## Risks and trade-offs

- `npm ci` replaces `node_modules` in this checkout. The owner's `node_app` container mounts
  nothing from it.
- Every grader loads `.claude/rules/security.md`, which describes the fixes of Y6, Y7 and Y11
  (D-02). Recorded, not prevented.
- The graders share this session's model. Their independence is of context.
- A grader keeps Y6, Y7 or X62 open on a ground no reproduction refutes: the run then ends below
  GOLD. That is the rule working.
- Past the appetite, P3 reproductions are cut first, each marked _(agent, not run)_.

## Rollback

Not applicable: the branch changes Markdown only.

## Security and data

Every reproduction runs on throwaway containers and a scratch `.env` written by the main thread.
The owner's `.env` files are never read, and the owner's Compose stack is never written to. The
Sentry capture is a local listener; no personal detail leaves the machine.

## References

- [`audit-2026-11-14.md`](../../audits/saas-readiness/audit-2026-11-14.md) and its kit,
  [`saas-reaudit-2026-11-14`](../saas-reaudit-2026-11-14/README.md)
- [`decisions.md`](../../audits/saas-readiness/decisions.md) of the audit folder: ADR-001, ADR-002,
  ADR-008, ADR-012
- [`FINAL-AUDIT-SUMMARY.md`](../../audits/saas-readiness/FINAL-AUDIT-SUMMARY.md) § 8
