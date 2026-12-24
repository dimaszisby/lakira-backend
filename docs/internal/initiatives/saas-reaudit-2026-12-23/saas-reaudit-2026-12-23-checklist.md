# SaaS re-audit, dated run of 2026-12-23 — Checklist

Checked against `217c5c8` (#459). The evidence this checklist names is kept outside the repository, in the
owner's `.git/saas-reaudit-2026-12-23/`.

## Phase 0 — Kit and approval

- [x] Evidence commit fixed, its CI read check by check, and told to the owner
- [x] Branch cut with `--no-track` in its own worktree; HEAD and upstream (none) verified in the same call
- [x] `private/bars-j1-j2.md` written, and its SHA-256 put in D-01
- [x] The four kit files, D-01 to D-03, before any evidence
- [x] The owner approves the plan and the verdict rule (2026-12-23)

## Phase 1 — Evidence

Setup

- [x] Newest official Node 24 checked against `SHASUMS256.txt`; versions recorded
- [x] `ra23-*` Postgres 18, Redis 7 with a password and RabbitMQ 3.13 on their own loopback ports
- [x] `git clone --no-local` of `217c5c8` and `a97307b`; scratch env files; `npm ci`; migrations; builds

Gates, each exit code in `gates/`

- [x] The six ADR-001 commands on the host and in a `node:24-bookworm` container laid out like CI's
      integration job; unit first, then integration
- [x] `db:migrate:test`, `build`, `docs:openapi:check`, `security:delta:gate`,
      `test:unit:security-framework`, `test:unit:coverage`, `test:integration:coverage`, `docker:smoke`
- [x] `contract:local:gate` as CI runs it, and with Redis integration on (Q25)
- [x] `test:smoke`: skipped, it targets a deployed URL

Graders

- [x] Four prompts in `graders/`, claims only; a script shows every id of D-02, ADR-013's table and the
      severity tags in them
- [x] Four graders on Opus at high effort, set in each call; four reports, and the private one, on disk
- [x] Measurements put back to the graders as facts; their final grades on disk
- [x] Citation sweep on Sonnet at medium effort, set in the call

Reproductions

- [x] J2 and J1 against the private bars, each with its positive control on `a97307b`
- [x] Z60, Z61, Z62, Y62's rest, #252's rest and B-85's rest against D-01 item 5
- [x] The window's migration, down and up, on a database that holds data
- [x] X62 and X60, since the window changed the worker's shutdown; J63 and J64 at the last run's bars
- [x] Q1, Z1 and K3 at the last run's bars, since the window changed the session code
- [x] C2 to C6, S1, S2
- [x] H63, H70 and J20; then carried P3s as the appetite allows
- [x] Fork run on a fresh clone, each step with a time limit; Appendix B scans

## Phase 2 — The record

- [x] New-finding issues filed, one a lane; a private advisory for a security hole
- [x] `docs/internal/audits/saas-readiness/audit-2026-12-23.md`, sections 1 to 10
- [x] `FINAL-AUDIT-SUMMARY.md`: top verdict, dated paragraph, "As of", lineage row, § 8, § 9
- [x] The audit `README.md`, `SAAS-BASE-CHECKLIST.md`, and `CLAUDE.md` and
      `docs/tutorials/fork-and-rebrand.md` where they name a run
- [x] Review of the record, then fixes
- [x] A search of the diff, the PR body and the issue drafts finds no detail of J1 or J2
- [x] Notes for the two advisories, in `private/`
- [ ] Commit, push, pull request into `dev` with `Closes #456`; its checks reported
- [ ] `ra23-*` containers and the fork's Compose project removed, by name
- [ ] After the merge: the comments and closes of D-03

## Discovered

- [x] Found: the tracker holds four open P2s the last verdict did not name (#236, #237, #242, #266) → in
      scope, D-01 item 11
- [x] Found: G1 is #415, already filed → D-05, withdrawn as new
- [x] Found: G24, measured, is P2 → D-06, #460
- [x] Found: the audit's records the code does not bear out (§ 4.4) → out of scope, filed with #462

## Acceptance

- [x] AC-1 — the audit; `git diff --stat` touches no other audit, register or todo
- [x] AC-2 — the audit's header
- [x] AC-3 — D-01 to D-03, approved 2026-12-23; the audit cites them
- [x] AC-4 — `graders/prompt-check.txt`; audit § 7
- [x] AC-5 — audit § 7, "Items whose grade moved"
- [x] AC-6 — audit § 4.2; the results are private
- [x] AC-7 — audit § 4.2, § 4.4 and § 6 (G20, G40, G60)
- [x] AC-8 — audit § 4.2
- [x] AC-9 — audit § 4.3
- [x] AC-10 — audit § 4.1
- [x] AC-11 — audit § 2
- [x] AC-12 — audit § 7 and § 8; D-07
- [x] AC-13 — the five documents
- [ ] AC-14 — the new findings are #460 to #464; the comments and closes follow the merge

## Gates

On the branch, which changes Markdown only, on Node 24 after `npm ci`:

- [x] typecheck — exit 0
- [x] lint — exit 0
- [x] format — exit 0, after one file was formatted
- [x] tests — exit 0 with coverage: unit 208 suites, 2407 passed; integration 62 suites, 586 passed, 23 skipped
      (Redis integration off; it was on for the evidence commit)
- [x] build — exit 0
- [x] OpenAPI — exit 0
- [x] security delta — skipped, no dependency changes; run on the evidence commit
- [x] image smoke — skipped, the image does not change; run on the evidence commit
