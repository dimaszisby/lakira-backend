# SaaS re-audit, dated run of 2026-12-19 — Checklist

Checked against `origin/dev` at `4efe5ca` (#429). The evidence this checklist names is kept outside the
repository, in the owner's `.git/saas-reaudit-2026-12-19/`.

## Phase 0, branch and kit

- [x] Branch cut with `--no-track`; HEAD and upstream (none) verified in the same call
- [x] The four kit files, D-01 to D-03 `Accepted`, before any evidence
- [x] `.git/saas-reaudit-2026-12-19/` with `started-at.txt`, `env.sh`, `gates/`, `graders/`, `repro/`

## Phase 1, evidence

Setup

- [x] Newest official Node 24 (v24.24.0 today) checked against `SHASUMS256.txt`; versions recorded
- [x] `ra19-pg` (postgres:18, 55432), `ra19-redis` (redis:7-alpine with password, 56379), `ra19-rmq`
      (rabbitmq:3.13-management-alpine, 35672/35673), on loopback
- [x] `git clone --no-local` of the evidence commit outside `.git`; `.env.test` from its example; `npm ci`

Gates, each exit code in `gates/`

- [x] The six ADR-001 commands on the host and in a `node:24-bookworm` container laid out like CI's
      integration job; unit first, then integration with `ENABLE_REDIS_INTEGRATION=true`
- [x] `db:migrate:test`, `build`, `docs:openapi:check`, `security:delta:gate`,
      `test:unit:security-framework`, `test:unit:coverage`, `test:integration:coverage`, `docker:smoke`
- [x] `contract:local:gate` as CI runs it and with Redis integration on, its venv on
      `/usr/local/bin/python3.12`
- [x] `test:smoke`: skipped, it targets a deployed URL; CI's push runs on the evidence commit recorded

Graders

- [x] Four prompts in `graders/`, claims only; before any grader starts, a `grep` shows every id of
      #431, #310, #388, #410, #415, #416, #420 to #426 and #430 in a prompt (the last run missed four)
- [x] Four graders on Opus at high effort, started after the install; four reports
- [x] Sonnet sweep at medium effort over every cited `path:line`; it grades nothing

Reproductions, timed ones alone on the machine

- [x] X62: K60 in both shapes, the lock case, four pool runs, the API process, the per-queue measure
- [x] X60: SIGTERM with sends in flight and jobs queued
- [x] K3: every case of D-01 item 5
- [x] K61: four rows in the production image; then the evidence runs (Redis paused, Redis back after
      10 s and after 60 s for #430, the lockout during an outage)
- [x] Q1 and Z1 as regression runs: the window changed the attempt counter and the rotation
- [x] #415's interleaving; K20 and K21's requests; Q40's names and colour; #416's filter
- [x] C2 to C6, S1, S2; then new P2 grounds, then P3 grounds as the appetite allows
- [x] Fork run on four clones, A to D; Appendix B scans

## Phase 2, the record

- [x] `docs/internal/audits/saas-readiness/audit-2026-12-19.md`, sections 1 to 10
- [x] `FINAL-AUDIT-SUMMARY.md`: top verdict, dated paragraph, "As of", caveat note, lineage row, § 8, § 9
- [x] The audit `README.md`, `SAAS-BASE-CHECKLIST.md`, `CLAUDE.md`'s audit paragraph,
      `docs/tutorials/fork-and-rebrand.md` § 5
- [x] Drafts: comments on #310, #420, #421, #415, #388, #316; issues or an advisory for new findings;
      a note on K3's advisory; a filing script the owner runs
- [x] Review of the record, then fixes
- [x] `ra19-*` containers, scratch clones, the mail stand-in and the Sentry listener removed
- [x] `.git/COMMIT_DRAFT-docs-431-saas-reaudit-2026-12-19` and `.git/PR_BODY-…`, written last

## Discovered

- [x] Found: fork B's port overlay named the ports of the owner's `ra29-*` containers, which were to be
      left alone. Their Postgres and RabbitMQ logs show every login refused, and no test connected to
      Redis, so nothing was read or written. The run then hung for 20 hours → fork B run again on a fresh
      clone and free ports, each step with a time limit
- [x] Found: `run-linux.sh` left out two of ADR-001's six commands → run in the same image after the same
      clean install
- [x] Found: J62's out-of-memory run did not show the write half its grader described → the second state the
      grader named, a failed snapshot, run as well, and it did
- [x] Found: the last audit graded Y65 closed in its § 4.3 and listed it as open in its § 9 → settled in this
      audit's § 4.3
- [x] Found: J1 and J2 → out of scope; private advisories drafted (D-06)
- [x] Found: J3 to J6, J20 to J28, J40 to J50 and J60 to J69 → out of scope; six issue drafts, and J40 under
      #416

## Acceptance

- [x] AC-1 — the dated audit exists; `git diff origin/dev` is empty on every other `audit-*.md`, the frozen
      register and `docs/internal/todos/`
- [x] AC-2 — the audit's header and its grader table
- [x] AC-3 — D-01 was written and approved before the first gate; the audit's §§ 1, 3 and 8 cite it
- [x] AC-4 — § 4.1, D-04
- [x] AC-5 — § 4.2, D-05
- [x] AC-6 — § 4.2, D-07
- [x] AC-7 — § 4.3; only #417 has no grade, because it waits on the owner
- [x] AC-8 — § 4.1, D-09
- [x] AC-9 — § 2; `test:smoke` is reported as skipped
- [x] AC-10 — §§ 7 and 8, D-10
- [x] AC-11 — the five live documents
- [x] AC-12 — drafted, not filed: ten issue comments, six issues, two advisories and a note for K3's

## Gates

On the evidence commit plus this run's Markdown, in a fresh clone, on Node 24.24.0:

- [x] typecheck, lint, format — exit 0
- [x] tests — exit 0 on the first run: unit 2339 passed, integration 584 passed
- [x] build — exit 0
- [x] OpenAPI (`docs:openapi:check`) — exit 0, no drift
- [x] security delta — exit 0, nothing blocking
- [x] image smoke — skipped for the branch, which changes Markdown only; exit 0 on the evidence commit
