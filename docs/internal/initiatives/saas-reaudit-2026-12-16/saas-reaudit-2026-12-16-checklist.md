# SaaS re-audit, dated run of 2026-12-16 — Checklist

Checked against `origin/dev` at `26c175d` (#414). The evidence and the logs this checklist names are
kept outside the repository, in the owner's `.git/saas-reaudit-2026-12-16/`.

## Phase 0 — branch and kit

- [x] `docs/418-saas-reaudit-2026-12-16` cut with `--no-track` from `origin/dev` at `26c175d`; HEAD
      and upstream (none) verified in the same call
- [x] This kit: `README.md`, `saas-reaudit-2026-12-16-plan.md`, this checklist, `decisions.md` with
      D-01 (verdict rule), D-02 (method) and D-03 (records), written before any evidence
- [x] The owner's approval of the plan and this checklist, 2026-12-16, before any gate or grader;
      D-01 to D-03 `Accepted`; evidence folder opened 11:20Z (`started-at.txt`)

## Phase 1 — evidence

- [x] The newest official Node 24 build (v24.24.0 on 2026-12-16) in `.git/tools/`, its checksum
      checked against `SHASUMS256.txt`; `node:24-bookworm` pulled; versions recorded
- [x] Throwaway `postgres:18`, `redis:7-alpine` (with `--requirepass` from `.git/tools/env.sh`) and
      `rabbitmq:3.13-management-alpine`, named `ra16-*`, on loopback ports 55432, 56379 and
      55672/55673; the broker on CI's `guest` login
- [x] `.git/saas-reaudit-2026-12-16/env.sh`, the scratch env file, written by the main thread
- [x] A fresh `git clone --no-local` of `26c175d` outside the repository; `npm ci`;
      `npm run migrate:test`
- [x] The six ADR-001 commands on the host and in the Linux container, each exit code recorded in
      `gates/`; the unit project first, then integration alone with `ENABLE_REDIS_INTEGRATION=true`
- [x] The gates beyond them: `build`, `docs:openapi:check`, `security:delta:gate`,
      `test:unit:security-framework`, `test:unit:coverage`, `test:integration:coverage`,
      `docker:smoke`, `contract:local:gate` (with Redis integration on, and as CI runs it),
      `test:smoke` (or skipped, with the reason); CI's push runs on `26c175d`
- [x] Four grader prompts, written from claims only, kept as files in `graders/`; each says no
      write to `.claude/agent-memory/` or any memory file
- [x] Four graders on Opus at high effort, started after the install; four reports in `graders/`
- [x] A Sonnet sweep at medium effort checks every `path:line` the verdict and each open P2 rests
      on; the main thread reads the lines behind the verdict itself
- [x] X62, the worker lock case: a live reset link, a reset job sending for 9 s, a password change
      for that user and a refresh 300 ms later, timed; three runs and a control
- [x] X62, the worker pool runs: D-01 item 4's four runs on the built evidence commit, a stand-in
      sender
- [x] X62, the API process: twenty invites at once, `DB_POOL_MAX=2`, a 9 s sender, queue off and
      broker stopped after boot, a profile read timed each second, `pg_stat_activity` sampled
- [x] Q1: thirty concurrent wrong-password logins for one fresh account, three trials, and a
      sequential control
- [x] Z1: twenty trials of an old-password login racing a password change, and twenty of a
      refresh-token rotation racing one
- [x] Q40: create and update with a 300-character name and a whitespace-only name; a 255-character
      name
- [x] #415: the interleaving of its steps, ten attempts each with a reset job and a verification
      job, `pg_locks` sampled to show both transactions waiting
- [x] X60: SIGTERM with jobs in flight; the broker lists no consumer and the jobs in flight finish
- [x] C2 to C6, S1, S2 reproduced as on the last run
- [x] Reproductions of the graders' new P2 grounds, and of P3 grounds as the appetite allows
- [x] Fork run on four clones, A to D, outside `.git/`
- [x] Appendix B scans
- [x] A `D-NN` entry at each grading call, when it is taken

## Phase 2 — the record

- [x] `docs/internal/audits/saas-readiness/audit-2026-12-16.md`
- [x] `docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`: the top verdict, the dated
      paragraph, "As of", the caveat note, the lineage row, § 8, § 9
- [x] `docs/internal/audits/saas-readiness/README.md` lists the run
- [x] `SAAS-BASE-CHECKLIST.md`: date, link, verdict, criteria, scorecard, top gaps
- [x] `CLAUDE.md` audit paragraph; `docs/tutorials/fork-and-rebrand.md` § 5 where it changes
- [x] `.git/ISSUE_BODY-reaudit-1216-*`: each new finding with labels by the register's D-01 and
      D-12; a closing or grading comment on #310, #386, #387 and #388; a comment on #415; filed
      by the owner with `.git/saas-reaudit-2026-12-16/file-issues.sh`, which skips a title
      already open
- [x] Throwaway containers `ra16-*` removed; the mail stand-in and the Sentry listener stopped

## Discovered

- [x] Found: the 2026-12-04 lock-case script fired the password change once a connection was seen
      `idle in transaction`, which presupposes a job that sends inside its transaction; against a
      job that sends after its commit it would fire after the send and measure nothing → in
      scope: `x62-lock.mjs` fires once the mail stand-in holds the job's send in flight (a new
      `GET /inflight` on the stand-in), and reports a run where no send is seen as void; changed
      before any reproduction ran
- [x] Found: the 2026-12-04 pool-run script queued its jobs with `seq 1 $N`, which counts down on
      macOS when N is 0 and queued a stray reset job in three of its four runs → in scope: the
      loops count up from 1 to N; changed before any reproduction ran
- [x] Found: both `contract:local:gate` runs exited 1 before any case ran: the host's only Python is
      3.9.6, the pinned `hypothesis==6.165.9` does not install on it, so the venv had no
      `schemathesis` ("Unable to find schemathesis") → in scope: rerun with a Python of 3.10 or
      newer for the venv; the first two runs are void, not gate results. Rerun on the host's
      Python 3.12 (D-06)
- [x] Found: the first Q40 run sent no `color` or `icon`, which the schema requires, so every
      request was refused for those as well as for the name → in scope: void; `q40.mjs` sends a
      valid colour and icon so only the name varies, rerun (D-09)
- [x] Found: the first C5 run's two database requests answered 400 on validation, so no error
      event reached the listener → in scope: two requests that pass validation were added to
      `c5.sh` and it was rerun (D-10)
- [x] Found: `c6.sh` cds into the clone, so a relative log path fails → in scope: rerun with an
      absolute path (D-10)
- [x] Found: `ACCESS_TOKEN_TTL_SEC=3`, set for K3, expired the main user's token, so the first
      `api-repro.mjs` run answered 401 past K3 → in scope: each section logs in again, rerun (D-11)
- [x] Found: K3 is a session-security defect, and `docs/reference/issue-tracker.md` says a
      security problem is never an issue but goes through private vulnerability reporting, while
      D-03 says every new finding gets an issue → in scope: K3 is drafted as an issue, and the
      filing script skips it with `K3_PRIVATE=1`; the owner chooses which route
- [x] Found: the drafted issue bodies linked the audit by a relative path, which does not resolve
      in an issue → in scope: every draft names the path as code text

## Acceptance

- [x] AC-1 — `audit-2026-12-16.md`, sections 1 to 10 in the last run's shape; `git diff --stat`
      on the other `audit-*.md`, the frozen register and `docs/internal/todos/` is empty
- [x] AC-2 — the audit's header and § 3: window `3e71521..26c175d`, evidence commit `26c175d`,
      graders with models and lanes, runtime, independence
- [x] AC-3 — D-01 in `decisions.md`, written before the first gate; cited in the audit's § 1 and
      § 8
- [x] AC-4 — the audit's § 4.1 and D-08: the queue grader's grade with `path:line`, the lock case,
      the pool runs and the API process reproduced; X62 open-progressed P3 on K60
- [x] AC-5 — the audit's § 4.2 and D-09: Q1 and Z1 closed-confirmed, Q40 open-progressed P3
- [x] AC-6 — the audit's § 4.3, the rows of #373 and #374
- [x] AC-7 — the audit's § 4.2 and D-07: #415 reproduced, 20 of 20
- [x] AC-8 — the audit's § 4.1: C1 to C6, S1, S2 and X60 graded with `path:line`; C1 by the
      fork run (§ 5)
- [x] AC-9 — the audit's § 4.3: each issue closed in the window graded; #384 listed as the last
      run's record
- [x] AC-10 — the audit's § 2 and D-06: every gate by name with its exit code, on Node v24.24.0
      after `npm ci`; `contract:local:gate` both ways; `test:smoke` skipped with the reason
- [x] AC-11 — the audit's § 7 and § 8, and D-13
- [x] AC-12 — `FINAL-AUDIT-SUMMARY.md`, the `CLAUDE.md` audit paragraph, the audit folder's
      `README.md`, `SAAS-BASE-CHECKLIST.md`, `docs/tutorials/fork-and-rebrand.md` § 5
- [ ] AC-13 — drafted: `.git/ISSUE_BODY-reaudit-1216-*` and
      `.git/saas-reaudit-2026-12-16/file-issues.sh`; filed only with the owner's OK

## Gates

On `26c175d` plus this run's Markdown files, after the docs, in a fresh clone on Node v24.24.0
(`.git/saas-reaudit-2026-12-16/branch-gates/`). The evidence gates, on `26c175d`, are
the audit's § 2.

- [x] typecheck — exit 0
- [x] lint — exit 0
- [x] format — exit 0
- [x] tests — exit 0: unit 203 suites, 2303 passed; integration 60 suites, 573 passed, with `ENABLE_REDIS_INTEGRATION=true`
- [x] build — exit 0
- [x] OpenAPI — exit 0
- [x] security delta — exit 0, `passed=true blocking=0`
- [ ] image smoke — skipped: the branch changes Markdown only; run on `26c175d` (audit § 2)
