# SaaS re-audit, dated run of 2026-12-28 — Plan

- **Status:** Done
- **Appetite:** 4 days; past that, cut reproductions of carried P3s rather than extend
- **Date:** 2026-12-28

ADR numbers without four digits refer to `docs/internal/audits/saas-readiness/decisions.md`. "The last run"
is `audit-2026-12-23.md` and its kit.

## Context and goals

The base's verdict, GOLD, is a record of `217c5c8`. `dev` is 52 commits further, with new sign-in, session
and organization behavior that no run has graded. This run grades it and states the verdict that D-01 gives,
whichever it is.

- **Evidence commit:** `ecc1c73b` (#547).
- **Window:** `217c5c8..ecc1c73b`, 52 commits, 693 files, 226 under `src/` against 28 last time, two
  migrations, ADR-0128 to ADR-0155.
- **Independence:** this session wrote none of the window, and takes no PR body, issue comment, commit
  message, ADR or status note as evidence of what a fix does.

## Acceptance criteria (those of #548, in its order)

- **AC-1** — `audit-2026-12-28.md` exists in the last run's shape; `git diff` is empty on every other
  `audit-*.md`, the frozen register and `docs/internal/todos/`. _Why:_ #548; ADR-002.
- **AC-2** — Its header states the window, the evidence commit, the graders with their models, efforts and
  lanes, the runtime, and that this session wrote none of the window. _Why:_ #548.
- **AC-3** — The owner approves D-01 before the first gate, grader or reproduction, and the audit cites it.
  _Why:_ #548; a rule written after the result bends to it.
- **AC-4** — Every prompt holds ADR-013's table and the severity tags word for word, shown by a script; every
  Partial names the missing part or the finding. _Why:_ #548.
- **AC-5** — The nine GOLD conditions carry a grade at `path:line`; X60, Q1, Z1, K3, J1, J2, J60 to J64 and
  #430 are read for regressions. _Why:_ #548.
- **AC-6** — G24, N7, N6's fixed part and G2 are graded and reproduced by D-01 item 4. _Why:_ #548.
- **AC-7** — Each id of the carried issues and each `SEC-20261226` finding carries a grade, or a reason.
  _Why:_ #548.
- **AC-8** — Y64, #238, #266, W7 and the five points of #244 carry a grade or a reason; #236 and #237 are
  listed as not graded. _Why:_ #548.
- **AC-9** — Each of the window's files has a line in a grader's ledger, or is listed as not graded; findings
  are at `path:line`, each marked new or older. _Why:_ #548; the owner's instruction for this run.
- **AC-10** — All 65 scorecard items are graded, and each one that moved says why. _Why:_ #548.
- **AC-11** — Every gate runs on Node 24 after a clean `npm ci` and is reported by name with its exit code,
  `contract:local:gate` and `docker:smoke` among them; a skipped gate is reported as skipped. _Why:_ #548.
- **AC-12** — `FINAL-AUDIT-SUMMARY.md`, the audit `README.md` and `SAAS-BASE-CHECKLIST.md` state the verdict
  and the next step. _Why:_ #548; ADR-002.
- **AC-13** — Each new finding has an issue, and a security hole a private advisory. After the merge, each
  issue the run confirms has a comment citing the audit. _Why:_ #548.

## Open questions

None. The owner said yes to the fifth grader (D-02).

## Out of scope

Fixing any finding. The frontend. Load testing beyond D-02's bars. Running the production deploy path.
Changing a setting on GitHub or on staging. Promoting `dev`. Publishing or closing an advisory. Editing an
earlier audit, the frozen register or a dated todo.

## Decisions expected

D-01 to D-03 now. Then one entry at the moment of each: a P0 or P1 that arrives; a P2 in a gated category; a
bar that cannot show its defect on `217c5c8`; a grade sent back; an item that cannot be graded; a gate failure
that goes to the owner; the verdict.

## Phases

### Phase 0 — Kit and approval

The worktree, this kit, the private bars, then a stop for the owner.

### Phase 1 — Evidence

1. Node 24, throwaway services, fresh clones, clean installs.
2. The gates on the host and in Linux, while the graders read.
3. Reproductions, the ones that can move the verdict first: category 1 (the private bars, G2, SEC-002 to
   -004, the session limits), then the conditions, then G24, N7, N6, the other security findings, the
   regression reads and the migrations; the carried P3s last, as the appetite allows.
4. The ledger check, the citation sweep, the fork run and the Appendix B scans.

If something fails ADR-001, the run still finishes: the owner is told at once, and the record states it.

### Phase 2 — The record

The dated audit, the live documents, the new-finding issues, a review of the record, the gates on the branch,
the commit and the pull request into `dev`, with its checks reported. After the merge, D-03's comments.

## Risks and trade-offs

- **A large window.** Eight times the source files of the last one. The ledger shows what was read; it does not
  show how well.
- **A stricter grader.** xhigh against high last time. D-01 item 7 separates "seen now" from "got worse".
- **No margin in category 1.** The rule was fixed knowing this.
- **A harness that proves nothing.** Hence a positive control on an older build for each fix.
- **A shared machine.** Docker has 4 CPUs and 5.8 GB, and twelve containers of the owner's use some of it.
- **One model.** Graders share this session's model; their independence is of context.

## Rollback

Not applicable: Markdown only. The run's migrations touch throwaway databases.

## Security and data

- Containers named `ra28-*`, on tmpfs and loopback, on ports 41000 to 41999, each checked free before use and
  removed with `docker rm -f -v`. No container this run did not start is touched.
- Clones in `~/development/scratch/ra28-*`. Logs, prompts and reports in `.git/saas-reaudit-2026-12-28/`.
- The owner's `.env` files are never read.
- Everything on J1, J2, K3 and an unfixed security hole stays in that folder's `private/`. Before the commit, a
  search of the diff, the PR body and the issue drafts for their details must find none.

## References

- [`audit-2026-12-23.md`](../../audits/saas-readiness/audit-2026-12-23.md) and its kit,
  [`saas-reaudit-2026-12-23`](../saas-reaudit-2026-12-23/README.md)
- [`decisions.md`](../../audits/saas-readiness/decisions.md) and
  [`README.md`](../../audits/saas-readiness/README.md) of the audit folder
- [Findings log of 2026-12-26](../../audits/security/audit-2026-12-26/findings-log.md)
