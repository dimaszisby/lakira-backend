# SaaS re-audit, dated run of 2026-12-04 — Plan

- **Status:** Done
- **Appetite:** 4 days — past that, cut the reproductions of P3 grounds rather than extend
- **Date:** 2026-12-04

ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012) refer to
`docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last run" is
`audit-2026-11-29.md` and its kit, `saas-reaudit-2026-11-29`.

## Context and goals

The last run (#363, evidence `7b77763`) put the base at **GOLD WITH CAVEATS**: ADR-001 passes on
every criterion, and of the nine GOLD conditions eight hold closed. X62 (#310) is open-progressed
at P3: an email the API process sends itself holds a pooled connection for the send. X62 is now
recorded fixed, as are three of that run's P2 findings: Z40 (#369), Z22 (#370) and Y22's rest
(#371). No dated run has seen any of these fixes.

This run confirms or refutes them, grades the rest of the window, and decides the verdict under a
rule written before any evidence ([D-01](decisions.md)).

- **Window:** `7b77763..3e71521`, 5 commits, 71 files, 17 of them under `src/`: #368 (the last
  run's own record, not graded), #377, #379, #381 and #383. They add ADR-0105 to ADR-0107 and the
  migration `20261202000001-names-unique-per-organization.cjs`, and amend ADR-0070, ADR-0080,
  ADR-0098, ADR-0100 and ADR-0104.
- **Evidence commit:** `3e71521`, `origin/dev` when the branch was cut.
- **Issues closed in the window:** #369, #370 and #371; #308 and #309 (closed on the last run's
  confirmation); #363 (the last run, not graded). #364 closed at `7b77763` itself and was graded
  by the last run.
- **Independence:** the session running this audit wrote none of the window.

## Acceptance criteria

Each criterion is one of #384's, in its order.

- **AC-1** — `audit-2026-12-04.md` exists in the shape of the last run; `git diff` on every other
  `audit-*.md`, the frozen register and `docs/internal/todos/` is empty.
  _Why:_ #384; ADR-002; ADR-0085 makes the register and the todos records.
- **AC-2** — The header states the window and the evidence commit, the graders with their models
  and lanes, the runtime, and that the session running it wrote none of the window.
  _Why:_ #384.
- **AC-3** — D-01 is in this kit before the first gate or grader runs, and the audit cites it.
  _Why:_ #384; a rule written after the result bends to it.
- **AC-4** — X62 carries the queue grader's grade with evidence at `path:line`, and a
  reproduction of both processes on a throwaway database and broker: the worker's four runs, and
  the API process's twenty concurrent invites on `DB_POOL_MAX=2` with a 9 s sender, with the queue
  off and with the broker stopped after boot, a profile read timed alongside. It is
  closed-confirmed only if the grader and the reproduction both find it closed (D-01 item 4).
  _Why:_ #384.
- **AC-5** — #378 is graded and reported; it gates only under D-01 item 5, at P1 or higher.
  _Why:_ #384.
- **AC-6** — Z40, Z22 and Y22's rest each carry a grade and a reproduction.
  _Why:_ #384; #369 to #371 say a dated run confirms the fix.
- **AC-7** — Y63, Y65, Y67 (#319) and Y64 (#316) are graded, or listed as not graded with the
  reason.
  _Why:_ #384.
- **AC-8** — C1 to C6, S1, S2 and X60 each carry a grade with evidence at `path:line`; C1's grade
  is the fork run's.
  _Why:_ #384; ADR-008, ADR-012.
- **AC-9** — Every issue closed in the window has a grade, or is listed as not graded with the
  reason.
  _Why:_ #384.
- **AC-10** — Every gate was run on Node 24 after a clean `npm ci`, `contract:local:gate` among
  them, and is reported by name with its exit code; a skipped gate is reported as skipped.
  _Why:_ #384; ADR-001 criterion 2.
- **AC-11** — All 65 scorecard items are regraded, each change traced to a grader's grade; ADR-001
  is evaluated criterion by criterion; the verdict follows from D-01 and from nothing else.
  _Why:_ #384; the scorecard is the root checklist's content.
- **AC-12** — `FINAL-AUDIT-SUMMARY.md`, the audit folder's `README.md`, `SAAS-BASE-CHECKLIST.md`,
  the `CLAUDE.md` audit paragraph and `docs/tutorials/fork-and-rebrand.md` § 5 point at the new
  run.
  _Why:_ #384; ADR-002.
- **AC-13** — #310 is closed if the run confirms X62, or stays open with this run's grade. Every
  new finding, P0 to P3, has an issue with its labels, and one a later run must confirm says so.
  Each is filed or commented only with the owner's OK.
  _Why:_ #384; `.claude/rules/workflow.md` § What's next.

## Open questions

None.

## Out of scope

Fixing any finding. The frontend. Load testing beyond X62. Billing, a gap kept on purpose since
#297. Any `.github/` edit. Editing an earlier audit, the frozen register or a dated todo. Running
the production deploy path: `main` has never run it, so Y64 is graded by reading.

## Decisions expected

- D-01: the verdict rule. D-02: the method. D-03: the records. All three written before any
  evidence.
- D-04 onward, each written when it is taken: any P1 that arrives, any grade on X62 or #378 that
  is not mechanical, any gate failure the rule sends to the owner, each scorecard item that
  moves, and any reading put to the owner.

## Phases

### Phase 0 — branch and kit

The branch, cut with `--no-track` from a freshly pulled `dev`, and this kit with D-01 to D-03.

### Phase 1 — evidence

The newest official Node 24 build, a clean `npm ci`, and every gate with its exit code, on the
host and the six ADR-001 commands again in a Linux container laid out like CI's integration job.
Four graders on Opus at high effort, started after the install. The main thread's reproductions on
throwaway services published below port 49152, so the owner's Compose stack on the default ports
is never touched. The fork run on four clones. The Appendix B scans.

### Phase 2 — the record

The dated audit, then the live documents that point at it, then an issue body for each new
finding and a comment on #310 closing it or giving this run's grade, which the owner files.

## Risks and trade-offs

- `npm ci` replaces `node_modules` in this checkout. The owner's `node_app` container mounts
  nothing from it.
- Every grader loads `CLAUDE.md` and `.claude/rules/`, which describe how several findings were
  fixed (D-02). Recorded, not prevented.
- The graders share this session's model. Their independence is of context.
- The Docker VM has about 6 GB, shared with the owner's five containers and the last run's three
  `ra29-*` containers, which are still running. A Jest worker was killed for memory on the last
  run (#372). This run leaves the `ra29-*` containers alone; a kill is handled by D-01 item 8.
- The queue grader keeps X62 open on a ground no reproduction refutes: the run then ends at GOLD
  WITH CAVEATS again. That is the rule working.
- Past the appetite, P3 reproductions are cut first, each marked _(agent, not run)_.

## Rollback

Not applicable: the branch changes Markdown only.

## Security and data

Every reproduction runs on throwaway containers and a scratch env file written by the main thread
under `.git/saas-reaudit-2026-12-04/`. The owner's `.env` files are never read, and the owner's
Compose stack is never written to. The Sentry capture is a local listener; no personal detail
leaves the machine.

## References

- [`audit-2026-11-29.md`](../../audits/saas-readiness/audit-2026-11-29.md) and its kit,
  [`saas-reaudit-2026-11-29`](../saas-reaudit-2026-11-29/README.md)
- [`decisions.md`](../../audits/saas-readiness/decisions.md) of the audit folder: ADR-001, ADR-002,
  ADR-008, ADR-012
- [`FINAL-AUDIT-SUMMARY.md`](../../audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
- Issue #384
