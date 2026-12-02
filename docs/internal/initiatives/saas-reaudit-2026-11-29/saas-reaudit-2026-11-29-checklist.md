# SaaS re-audit, dated run of 2026-11-29 — Checklist

Checked against `origin/dev` at `7b77763` (#366). The evidence and the logs this checklist names are
kept outside the repository, in the owner's `.git/saas-reaudit-2026-11-29/`.

## Phase 0 — branch and kit

- [x] `docs/363-saas-reaudit-2026-11-29` cut with `--no-track` from `origin/dev` at `7b77763`; HEAD
      and upstream verified in the same call
- [x] This kit: `README.md`, `saas-reaudit-2026-11-29-plan.md`, this checklist, `decisions.md` with
      D-01 (verdict rule), D-02 (method) and D-03 (records), written before any evidence

## Phase 1 — evidence

- [x] The newest official Node 24 build in `.git/tools/`, checksum checked; `node:24-bookworm`
      pulled; versions recorded
- [x] Throwaway `postgres:18`, `redis:7-alpine`, `rabbitmq:3.13-management-alpine` on loopback
      ports below 49152; `npm run db:migrate:test`
- [x] `npm ci`, then the six ADR-001 commands on the host and in the Linux container, each exit code
      recorded (audit § 2)
- [x] The gates beyond them: build, `docs:openapi:check`, `security:delta:gate`,
      `test:unit:security-framework`, unit and integration coverage, `docker:smoke`,
      `contract:local:gate`, `test:smoke`; CI on `7b77763` (audit § 2)
- [x] Four grader prompts, written from claims only, kept as files in `graders/`
- [x] Four graders on Opus 5.5 started after the install; four reports in `graders/`
- [x] Each grader's cited lines verified by the main thread: the verdict's and every open P2's
      (the smoke release check sits at `run-smoke.mjs:201`, one line from the cite)
- [x] Reproductions deciding the verdict: Y6 (both paths), Y7, X62 (D-01 item 4's four runs and the
      grader's API ground, D-08), X60; C2 to C6, S1, S2 (audit § 4.1)
- [x] Reproductions of the owed fixes: Y11, Y20, Y22, Y61, Y62, #364 (a sabotaged copy fails the
      gate), #351 (audit § 4.2)
- [x] Reproductions of the graders' new P2 grounds: Z40 (reproduced); Z22 by its cited lines, not
      runnable without CI; Y21, Y8, Y10, Y40 among the P3s (audit § 4.4, § 6)
- [x] Fork run on four clones, A to D; fork B's step 5 on the host after two container runs lost a
      Jest worker to the VM's memory (audit § 5)
- [x] Appendix B scans (audit § 6)
- [x] A `D-NN` entry at each grading call, when it is taken: D-04 to D-09

## Phase 2 — the record

- [x] `docs/internal/audits/saas-readiness/audit-2026-11-29.md`
- [x] `docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`: top verdict, the dated
      paragraph, "As of", the caveat note, the lineage row, § 8 item 15, § 9
- [x] `docs/internal/audits/saas-readiness/README.md` lists the run
- [x] `SAAS-BASE-CHECKLIST.md`: date, link, verdict, criteria, scorecard, commands, top gaps
- [x] `CLAUDE.md` audit paragraph; `docs/tutorials/fork-and-rebrand.md` § 5, which also settles Z27
- [ ] `.git/ISSUE_BODY-reaudit-1129-*`: Z40, Z22, Y22's rest, the out-of-memory kill, and four P3
      bundles, with labels by the register's D-01 and D-12; comments closing #308 and #309 and
      keeping #310 open; a comment on #319 on Y63, Y65 and Y67. Filed by the owner with
      `.git/saas-reaudit-2026-11-29/tools/file-issues.sh`, which skips a title already open

## Discovered

- [x] Found: the first host `npm test` failed three unit tests on this run's own exported broker
      login → in scope: D-04, the cause reproduced, the broker re-laid as CI's, the gates rerun;
      the owner read criterion 2 on the reruns and CI on 2026-12-01
- [x] Found: three lane files gave regression ids without their claims (queue: V6, U3, B-85, B-89,
      B-86, B-67; fork and API: B-72, B-02; architecture: X46, X49, X50, S15, B-31, B-37, T8), and
      the graders left them ungraded → in scope: each grader was sent the last run's claim text and
      graded them in its report

- [x] Found: the first API reproduction sourced the run's env file, whose `DATABASE_URL` names the
      throwaway test database, so its server wrote there while the fixtures queried the repro
      database → in scope: rerun against the repro database; the stray rows are in a throwaway
      database the test setup truncates
- [x] Found: typed ESLint parses the file on disk, not stdin, so the first C4 probes measured
      nothing → in scope: rerun with the arguments of `__tests__/helpers/eslint-boundary-cases.ts`
- [x] Found: macOS has no `timeout`, so the first C6 starts never ran → in scope: rerun with a
      `perl` alarm
- [x] Found: fork B's `npm test` lost a Jest worker to the VM's memory in both container runs → in
      scope: run unchanged on the host (audit § 5); the kill is drafted as an issue (D-07)
- [x] Found: fork B's first host attempt reached the owner's Postgres on 5432 through the fork's
      `TEST_DATABASE_URL`, refused at authentication, nothing written → in scope: recorded in the
      audit's § 5; the second exported the URL with the spare port
- [x] Found: Jest finds no test under a `.git/` directory → in scope: the host run used a copy in the
      session scratchpad, its logs kept under `.git/`

## Acceptance

- [x] AC-1 — `git status` names only this run's files; no other `audit-*.md`, the frozen register or
      `docs/internal/todos/` changed
- [x] AC-2 — audit header: window, evidence commit, grader table with models and lanes, runtime, the
      independence paragraph
- [x] AC-3 — D-01 dated 2026-11-29, approved in the plan before the first gate; audit § 1 and § 8
- [x] AC-4 — audit § 4.1: Y6, Y7 and X62 with grades, `path:line` and the observed numbers; X62 on a
      throwaway broker and database
- [x] AC-5 — audit § 4.2; Y64 graded by reading, not run, with the reason
- [x] AC-6 — audit § 4.1, rows C1 to C6, S1, S2
- [x] AC-7 — audit § 4.3; #253 could not be graded, #299 and #321 to #346 not graded, each with the
      reason
- [x] AC-8 — audit § 2, every gate with its exit code on Node 24.22.3 after `npm ci`; `test:smoke`
      skipped, with the reason
- [x] AC-9 — audit § 7 and § 8; D-09
- [ ] AC-10 — the live documents are done; the issues wait on the owner's OK

## Gates

On the branch at `7b77763` plus this run's Markdown, after the docs. The evidence gates, on
`7b77763`, are the audit's § 2.

Run on 2026-12-01, Node 24.22.3, npm 11.19.1, on the macOS host against the throwaway database,
Redis and broker, after `npm run db:migrate:test` (exit 0).

- [x] typecheck — exit 0
- [x] lint — exit 0
- [x] format — exit 0, and again after the review's edits
- [x] tests — exit 0: unit 1992 passed; integration 389 passed, 8 skipped
- [x] build — exit 0
- [x] OpenAPI — exit 0, no drift
- [x] security delta — exit 0, `passed=true blocking=0`
- [ ] image smoke — skipped on the branch: it changes Markdown only. Run on `7b77763`, exit 0 (audit
      § 2)
