# SaaS re-audit, dated run of 2026-12-04 — Checklist

Checked against `origin/dev` at `3e71521` (#383). The evidence and the logs this checklist names are
kept outside the repository, in the owner's `.git/saas-reaudit-2026-12-04/`.

## Phase 0 — branch and kit

- [x] `docs/384-saas-reaudit-2026-12-04` cut with `--no-track` from `origin/dev` at `3e71521`; HEAD
      and upstream (none) verified in the same call
- [x] This kit: `README.md`, `saas-reaudit-2026-12-04-plan.md`, this checklist, `decisions.md` with
      D-01 (verdict rule), D-02 (method) and D-03 (records), written before any evidence
- [x] The owner's approval of the plan and this checklist, 2026-12-04, before any gate or grader

## Phase 1 — evidence

- [x] The newest official Node 24 build (v24.23.0 on 2026-12-04) in `.git/tools/`, its checksum
      checked against `SHASUMS256.txt`; `node:24-bookworm` pulled; versions recorded
- [x] Throwaway `postgres:18`, `redis:7-alpine` and `rabbitmq:3.13-management-alpine`, named
      `ra04-*`, on loopback ports 44432, 44379 and 44672/44673; the broker on CI's `guest` login,
      no broker login exported; `npm run db:migrate:test`
- [x] `.git/saas-reaudit-2026-12-04/env.sh`, the scratch env file, written by the main thread
- [x] `npm ci`, then the six ADR-001 commands on the host and in the Linux container, each exit code
      recorded in `gates/`
- [x] The gates beyond them: `build`, `docs:openapi:check`, `security:delta:gate`,
      `test:unit:security-framework`, `test:unit:coverage`, `test:integration:coverage`,
      `docker:smoke`, `contract:local:gate`, `test:smoke` (or skipped, with the reason); CI's push
      runs on `3e71521`
- [x] Four grader prompts, written from claims only, kept as files in `graders/`; each says no
      write to `.claude/agent-memory/`
- [x] Four graders on Opus at high effort, started after the install; four reports in `graders/`
- [x] A Sonnet sweep at medium effort checks every `path:line` the verdict and each open P2 rests
      on; the main thread reads the lines behind the verdict itself
- [x] X62, the worker: D-01 item 4's four runs on the built evidence commit, a stand-in sender
- [x] X62, the API process: twenty invites at once, `DB_POOL_MAX=2`, a 9 s sender, queue off and
      broker stopped after boot, a profile read timed each second, `pg_stat_activity` sampled
- [x] X60: SIGTERM with jobs in flight; the broker lists no consumer and the jobs in flight finish
- [x] Z40: a member of two organizations creates a metric and a category under a name they use in
      the other; the migration's `down` and `up` on a scratch database
- [x] Z22: CI's contract command run locally on a copy whose spec admits a value the API refuses;
      the contract job's log on `3e71521` names the profile it ran
- [x] Y22's rest: each of the six operations #371 named, sent the value the spec now refuses
- [x] C2 to C6, S1, S2 reproduced as on the last run; #378 if its ground runs within the appetite
- [x] Reproductions of the graders' new P2 grounds, and of P3 grounds as the appetite allows
- [x] Fork run on four clones, A to D, outside `.git/` (Jest finds no test under it)
- [x] Appendix B scans
- [x] A `D-NN` entry at each grading call, when it is taken

## Phase 2 — the record

- [x] `docs/internal/audits/saas-readiness/audit-2026-12-04.md`
- [x] `docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`: the top verdict, the dated
      paragraph, "As of", the caveat note, the lineage row, § 8 item 16, § 9
- [x] `docs/internal/audits/saas-readiness/README.md` lists the run
- [x] `SAAS-BASE-CHECKLIST.md`: date, link, verdict, criteria, scorecard, commands, top gaps
- [x] `CLAUDE.md` audit paragraph; `docs/tutorials/fork-and-rebrand.md` § 5, which also settles Q23
- [ ] `.git/ISSUE_BODY-reaudit-1204-*`: Q1, Z1 and Q40 (P2), four P3 bundles, with labels by the
      register's D-01 and D-12; comments keeping #310 open with this run's grade, and on #319,
      #320, #372, #373 and #378. Filed by the owner with
      `.git/saas-reaudit-2026-12-04/file-issues.sh`, which skips a title already open

## Discovered

- [x] Found: `src/config/loadEnv.ts` reads `.env.test`, then `.env`, from the working directory for
      every key not already set, so gates run in this checkout would take the owner's files for
      anything the scratch env leaves unset → in scope: every gate and reproduction runs in a fresh
      `git clone --no-local` of `3e71521` outside `.git/`, which holds only the two `.example`
      files; `node_modules` in the owner's checkout is left alone
- [x] Found: npm 11.21.3 (Node 24.23.0) holds back unapproved install scripts; `npm ci` exited 0
      without running `fsevents`'s install or `unrs-resolver`'s postinstall → in scope: recorded
      with the gates; a gate that fails on it is read under D-01 item 1
- [x] Found: the first X62 worker run started on 34 queued jobs, not 12: the API run with the broker
      stopped had published verification jobs before the stop, and the purge that follows a broker
      restart failed silently; the run waited for 34 emails where 13 were owed → in scope: stopped,
      void; `x62.sh` now waits for the broker, refuses a dirty broker and counts emails owed; all
      four runs rerun
- [x] Found: ESLint 9 has no `unix` formatter, so the first lint probes counted nothing → in scope:
      void; rerun with the arguments of `__tests__/helpers/eslint-boundary-cases.ts` (stdin,
      `project:false`, JSON)
- [x] Found: the first X62 worker-lock runs gave the user its first reset link, so the job had no
      prior row to lock and the grader's precondition was not set → in scope: kept as a variant;
      rerun with a live link first (D-05)
- [x] Found: the first C6 production starts were refused on the template's development settings
      (mail provider, a localhost frontend URL, the default broker login) before the URL check →
      in scope: void for production; rerun with those set to production-shaped values
- [x] Found: `contract:local:gate` exits 1 with Redis integration on and 0 as CI runs it → in
      scope: D-06, graded by the fork and API grader as Q25
- [x] Found: `contract:local:gate` looks for `.venv-schemathesis` in the repository root; the last
      run used the owner's → in scope: a venv of its own in the gate clone, Schemathesis 4.4.4 as
      CI pins it

## Acceptance

- [x] AC-1 — `git status` names only this run's files; no other `audit-*.md`, the frozen register or
      `docs/internal/todos/` changed
- [x] AC-2 — audit header: window, evidence commit, grader table with models, effort and lanes,
      runtime, the independence paragraph
- [x] AC-3 — D-01 dated 2026-12-04, approved before the first gate (evidence folder opened
      10:19Z, first gate 10:24Z); audit § 1 and § 8
- [x] AC-4 — audit § 4.1: X62 graded by the queue grader with `path:line`, both processes
      reproduced on a throwaway database and broker; not closed-confirmed (D-04, D-05)
- [x] AC-5 — audit § 4.2: #378 graded open-unchanged, P3, by reading; not a condition
- [x] AC-6 — audit § 4.2: Z40 and Z22 closed-confirmed, Y22's rest open-progressed at P3, each
      reproduced
- [x] AC-7 — audit § 4.2: Y63, Y65, Y67 and Y64 graded by reading, not run, with the reason
- [x] AC-8 — audit § 4.1, rows C1 to C6, S1, S2, X60; C1 by the fork run (§ 5)
- [x] AC-9 — audit § 4.3; #363 not graded, with the reason
- [x] AC-10 — audit § 2, every gate with its exit code on Node 24.23.0 after `npm ci`,
      `contract:local:gate` among them; `test:smoke` skipped, with the reason
- [x] AC-11 — audit § 7 and § 8; D-08
- [x] AC-12 — the five live documents point at the run
- [ ] AC-13 — the issues and comments wait on the owner's OK; #310 stays open with this run's grade

## Gates

On `3e71521` plus this run's ten Markdown files, after the docs. The evidence gates, on
`3e71521`, are the audit's § 2.

Run on 2026-12-06, Node 24.23.0, npm 11.21.3, on the macOS host in a fresh clone with the
branch's files copied in, against the throwaway database, Redis and broker, after `npm ci` (exit 0)
and `npm run db:migrate:test` (exit 0).

- [x] typecheck — exit 0
- [x] lint — exit 0
- [x] format — exit 0
- [x] tests — exit 0: unit 2028 passed; integration 429 passed
- [x] build — exit 0
- [x] OpenAPI — exit 0, no drift
- [x] security delta — exit 0, `passed=true blocking=0`
- [ ] image smoke — skipped on the branch: it changes Markdown only. Run on `3e71521`, exit 0 (audit
      § 2)
