# SaaS re-audit, dated run of 2026-12-23 — Plan

- **Status:** Done
- **Appetite:** 3 days; past that, cut reproductions of carried P3s rather than extend
- **Date:** 2026-12-23

ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012, ADR-013) refer to
`docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last run" is
`audit-2026-12-22.md` and its kit, `saas-reaudit-2026-12-22`.

## Context and goals

The last run put the base at NOT FORK-READY on one thing: category 1 at 75%, with J2 open. Its fix is
merged and the grades are now defined. This run grades the fix and the rest of the window, and states the
verdict that D-01 gives, whichever it is.

- **Evidence commit:** `217c5c8` (#459), `origin/dev` when the kit was written, every CI check green or
  skipped by design.
- **Window:** `a97307b..217c5c8`, 6 commits, 129 files: #443 (the last run's own record, not graded), #449
  (ADR-0124, ADR-0125), #451, #454 (ADR-0126), #455 (the rubric this run applies, not graded) and #459
  (ADR-0127, closed #376).
- **Known, not new:** #457 and #458, two P3 bugs found while #376 was fixed.
- **Independence:** this session wrote none of the window and takes no PR body, issue comment, commit
  message, ADR or status note as evidence of what a fix does.

## Acceptance criteria (those of #456, in its order)

- **AC-1** — `audit-2026-12-23.md` exists in the last run's shape; `git diff` is empty on every other
  `audit-*.md`, the frozen register and `docs/internal/todos/`. _Why:_ #456; ADR-002; ADR-0085.
- **AC-2** — Its header states the window, the evidence commit, the graders with their models and lanes,
  the runtime, and that this session wrote none of the window. _Why:_ #456.
- **AC-3** — D-01 is approved in the kit before the first gate or grader runs, and the audit cites it.
  _Why:_ #456; a rule written after the result bends to it.
- **AC-4** — Every grader's prompt holds ADR-013's table and the severity tags word for word, shown by a
  script; every Partial names the missing part or the finding. _Why:_ #456; the last run's D-08.
- **AC-5** — Every item whose grade moves with no code change is listed as moved by ADR-013. _Why:_ #456.
- **AC-6** — J2 and J1 are each graded and reproduced against the private bars; the public record holds
  their id, severity and grade only. _Why:_ #456; the owner's instruction for this run.
- **AC-7** — The rest of the window (#449, #451, #454, #459) is graded for regressions at `path:line`.
  _Why:_ #456.
- **AC-8** — Z60, Z61, Z62 and the rests of Y62, #252 and B-85 are graded as fixes against D-01 item 5.
  _Why:_ #456; #376 merged before the run.
- **AC-9** — #417, Y64 (#316, with #254), H63, H70, J20 and every bundled P3 issue each carry a grade, or
  are listed as not graded with the reason. _Why:_ #456; the last run's § 9 items 3 to 6.
- **AC-10** — C1 to C6, S1, S2, X60 and X62 each carry a grade at `path:line`; C1's is the fork run's.
  _Why:_ #456; ADR-008; ADR-012.
- **AC-11** — Every gate runs on Node 24 after a clean `npm ci` and is reported by name with its exit code,
  `contract:local:gate` and `docker:smoke` among them; a skipped gate is reported as skipped. _Why:_ #456;
  ADR-001 criterion 2.
- **AC-12** — All 65 scorecard items are graded, ADR-001 is evaluated criterion by criterion, and the
  verdict follows from D-01 alone. _Why:_ ADR-001; the last run's AC-14.
- **AC-13** — `FINAL-AUDIT-SUMMARY.md`, the audit `README.md` and `SAAS-BASE-CHECKLIST.md` state the verdict
  and the next step; `CLAUDE.md` and `docs/tutorials/fork-and-rebrand.md` follow where they name a run.
  _Why:_ #456; ADR-002.
- **AC-14** — Each issue the run confirms is closed with a comment citing the audit; each new finding has an
  issue, and a security hole a private advisory. _Why:_ #456; D-03. The comments wait for the merge.

## Open questions

None.

## Out of scope

Fixing any finding, #457 and #458 included. The frontend. Load testing beyond D-01's bars. Billing. Running
the production deploy path. Answering #417. Promoting `dev` (#444, #407). Publishing or closing an advisory.
Editing an earlier audit, the frozen register or a dated todo.

## Decisions expected

D-01 to D-03 now. Then one entry at the moment of each: a P0 or P1 that arrives; a J1, J2 or #376 grade that
is not mechanical; a grade sent back under D-01 item 6; a gate failure the rule sends to the owner; the
verdict.

## Phases

### Phase 0 — Kit and approval

The worktree, this kit, the private bars, then a stop for the owner.

### Phase 1 — Evidence

1. Node 24, throwaway services, two fresh clones (`217c5c8`, `a97307b`), clean installs.
2. Gates on the host and in Linux, static ones side by side; the four graders read meanwhile.
3. Reproductions, with nothing else of this run beside them: J2 and J1 first, since the verdict turns on them; then
   #376's items; the conditions; the regression reads; the window's migration down and up on a database
   that holds data; carried P3s last, as the appetite allows.
4. The fork run, the Appendix B scans and the citation sweep.

If J2 misses its bar, the run still finishes: the owner is told at once, and the record states the verdict.

### Phase 2 — The record

The dated audit, the live documents, the new-finding issues, a review of the record, the gates on the
branch, the commit and the pull request. After the merge, the comments and closes of D-03.

## Risks and trade-offs

- **A harness that proves nothing.** A script that cannot show a defect cannot show that it is gone, so the
  bars of J1, J2 and Z60 have a positive control on `a97307b`.
- **A shared machine.** Another session and the owner's containers use the same four Docker CPUs and 5.8 GB.
  Graders and gates overlap; suites and timed runs do not.
- **Exposure.** Graders load rules files that describe the fixes. Recorded, not prevented; the
  reproductions do not depend on it.
- **One model.** Graders share this session's model; their independence is of context.
- **No margin in category 1.** See D-01 item 6. The rule was fixed knowing this.

## Rollback

Not applicable: Markdown only. The run's migrations touch throwaway databases.

## Security and data

- Containers named `ra23-*`, all on loopback: Postgres 43432 (43433 over TLS), Redis 43379, RabbitMQ 43672
  and 43673, mail stand-ins 43025 and 43080, a Sentry listener 43090, the app and worker 43500 and 43501,
  the contract server 43400, the fork's services 43532, 43579 and 43572. Each is checked free before use.
- The Compose services and databases, the `ra29-*` containers, the other session's branches and folders,
  and the main checkout are never touched. The owner's `.env` files are never read.
- Clones sit in this session's scratch folder; logs, prompts and reports in `.git/saas-reaudit-2026-12-23/`.
- J1's and J2's claims, bars, scripts, numbers and grader report stay in that folder's `private/`. Before
  the commit, a search of the diff, the PR body and the issue drafts for their details must find none.

## References

- [`audit-2026-12-22.md`](../../audits/saas-readiness/audit-2026-12-22.md) and its kit,
  [`saas-reaudit-2026-12-22`](../saas-reaudit-2026-12-22/README.md)
- [`decisions.md`](../../audits/saas-readiness/decisions.md) and
  [`README.md`](../../audits/saas-readiness/README.md) of the audit folder
- Issues #456, #376, #417, #316, #457, #458, #445 to #447, #435 to #438, #422 to #426, #389 to #392
