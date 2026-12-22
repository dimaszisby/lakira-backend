# SaaS re-audit, dated run of 2026-12-22 — Checklist

Checked against `origin/dev` at `a97307b` (#441). The evidence this checklist names is kept outside the
repository, in the owner's `.git/saas-reaudit-2026-12-22/`.

## Phase 0, branch and kit

- [x] Branch cut with `--no-track`; HEAD and upstream (none) verified in the same call
- [x] The four kit files, D-01 to D-03, before any evidence
- [x] `.git/saas-reaudit-2026-12-22/` with `started-at.txt`, `env.sh`, `gates/`, `graders/`, `repro/`
- [x] The owner approves the plan and this checklist (2026-12-22)

## Phase 1, evidence

Setup

- [x] Newest official Node 24 checked against `SHASUMS256.txt`; versions recorded
- [x] `ra22-pg` (postgres:18, 42432), `ra22-redis` (redis:7-alpine with password, 42379), `ra22-rmq`
      (rabbitmq:3.13-management-alpine, 42672 and 42673), a mail stand-in on 42025, all on loopback
- [x] `git clone --no-local` of the evidence commit outside `.git`; `.env.test` from its example and a
      scratch env file; `npm ci`; migrations

Gates, each exit code in `gates/`

- [x] The six ADR-001 commands on the host and in a `node:24-bookworm` container laid out like CI's
      integration job; unit first, then integration with `ENABLE_REDIS_INTEGRATION=true`
- [x] `db:migrate:test`, `build`, `docs:openapi:check`, `security:delta:gate`,
      `test:unit:security-framework`, `test:unit:coverage`, `test:integration:coverage`, `docker:smoke`
- [x] `contract:local:gate` as CI runs it and with Redis integration on
- [x] `test:smoke`: skipped, it targets a deployed URL; CI's push run on the evidence commit recorded

Graders

- [x] Four prompts in `graders/`, claims only, each forbidding writes to `.claude/agent-memory/`; before
      any grader starts, a `grep` shows every id of D-02 in a prompt
- [x] Four graders on Opus at high effort, started after the install; four reports on disk; a
      supplementary grader for Y65 (J41 graded through J60 and J61, D-07)
- [x] Sonnet sweep at medium effort over every cited `path:line`; it grades nothing

Reproductions, timed ones alone on the machine

- [x] J60 and J61: Redis paused, the reads and creates of D-01 item 4, `pg_stat_activity`
- [x] J62: out of memory with `noeviction`, and `MISCONF`; reads, writes, five log creates
- [x] J63: worker on a pool of two, dummy-log jobs, a reset email
- [x] J64: SIGTERM to the API and the worker with Redis paused
- [x] #430: a 120 s outage past the retry budget, and a 10 s control
- [x] X62's K60 shape and X60's SIGTERM; Q1 and Z1 at the last run's bars
- [x] Z41's lint case and the rest of #375 that runs; #388's names
- [x] J1 and J2 as their advisories describe them
- [x] C2 to C6, S1, S2; then P3 grounds as the appetite allows
- [x] Fork run on fresh clones, each step with a time limit; Appendix B scans

## Phase 2, the record

- [x] `docs/internal/audits/saas-readiness/audit-2026-12-22.md`, sections 1 to 10
- [x] `FINAL-AUDIT-SUMMARY.md`: top verdict, dated paragraph, "As of", lineage row, § 8, § 9
- [x] The audit `README.md`, `SAAS-BASE-CHECKLIST.md`, `CLAUDE.md`'s audit paragraph,
      `docs/tutorials/fork-and-rebrand.md` § 5
- [x] Drafts D-03 names; notes for the J1 and J2 advisories; a filing script the owner runs
- [x] Review of the record, then fixes
- [x] `ra22-*` containers, the fork's Compose project and the mail stand-in removed, by name; the
      scratch clones are left for the owner to delete (this session does not run recursive deletes)
- [x] `.git/COMMIT_DRAFT-docs-442-saas-reaudit-2026-12-22` and `.git/PR_BODY-…`, written last

## Discovered

- [x] Found: #430, #433, #434 and #375 were closed before any dated run → in scope, D-03
- [x] Found: #442's list of conditions leaves out X62 → in scope, graded as a condition (D-01 item 3)
- [x] Found: the prompts gave no claim for Y65 or J41 → in scope, a supplementary grader for Y65, J41
      through J60 and J61 (D-07); the supplementary grader's ids renumbered (D-05)
- [x] Found: the checklist the graders get does not define Pass, Partial or Missing, and the verdict
      turned on it → owner decided for this run (D-08, D-09); the standing question is drafted as an
      issue in `.git/ISSUE_BODY-reaudit-1222-scorecard.md`, filed with the owner's OK
- [x] Found: H20 to H22, H40 to H44, H62, H63, H70, H71 → out of scope, drafted as three issues,
      filed with the owner's OK

## Acceptance

- [x] AC-1
- [x] AC-2
- [x] AC-3
- [x] AC-4
- [x] AC-5
- [x] AC-6
- [x] AC-7
- [x] AC-8
- [x] AC-9
- [x] AC-10
- [x] AC-11
- [x] AC-12
- [x] AC-13
- [x] AC-14
- [x] AC-15
- [x] AC-16

## Gates

On the evidence commit plus this run's Markdown, in a fresh clone, on Node 24:

- [x] typecheck
- [x] lint
- [x] format
- [x] tests
- [x] build
- [x] OpenAPI (`docs:openapi:check`)
- [x] security delta
- [x] image smoke: skipped on the branch, which changes Markdown only; exit 0 on the evidence commit
