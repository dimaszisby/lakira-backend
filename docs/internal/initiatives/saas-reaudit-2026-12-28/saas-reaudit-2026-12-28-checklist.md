# SaaS re-audit, dated run of 2026-12-28 — Checklist

Checked against `ecc1c73b` (#547). The evidence is kept outside the repository, in the owner's
`.git/saas-reaudit-2026-12-28/`.

## Phase 0 — Kit and approval

- [x] Evidence commit fixed, its CI read check by check, and told to the owner
- [x] Branch cut with `--no-track` in its own worktree; HEAD and upstream (none) verified in the same call
- [x] `private/bars-j1-j2-k3.md` written, and its SHA-256 put in D-01
- [x] `lanes/`: each of the 693 files in exactly one lane, by script
- [x] The four kit files, D-01 to D-03, before any evidence
- [x] The owner approves the plan, the verdict rule and the fifth grader (2026-12-28)

## Phase 1 — Evidence

Setup

- [x] Node 24.24.0 checked against `SHASUMS256.txt`
- [x] `ra28-*` Postgres, Redis with a password and RabbitMQ, for the host and for Linux
- [x] `git clone --no-local` of `ecc1c73b`, `217c5c8` and `a97307b`; `npm ci`; migrations; builds

Gates, each exit code in `gates/`

- [x] The six ADR-001 commands, on the host and in Linux
- [x] `db:migrate:test`, `build`, `docs:openapi:check`, `security:delta:gate`, `test:unit:security-framework`,
      `test:unit:coverage`, `test:integration:coverage`, `docker:smoke`
- [x] `contract:local:gate` as CI runs it, and with Redis integration on
- [x] `test:smoke`: skipped, it targets a deployed URL

Graders

- [x] The prompts, claims only; a script shows every id of D-02, ADR-013's table and the severity tags
- [x] The graders, model and effort set in each call; reports and ledgers on disk
- [x] The ledger check: no file of a lane without a line
- [x] Measurements put back as facts; final grades on disk
- [x] Citation sweep on Sonnet at medium effort

Reproductions

- [x] J2, J1 and K3 against the private bars
- [x] G2 with Q3, SEC-002 to -004, the session limits and the session list
- [x] G24, N7, N6's fixed part
- [x] SEC-001, -005, -008 to -011; the image for -014
- [x] C2 to C6, S1, S2, X62; X60, Q1, Z1, J60 to J64, #430
- [x] Both migrations, up, down and up, on a database that holds data
- [x] Every new P0, P1, and P2 in a gated category
- [x] Carried P3s, as the appetite allows
- [x] Fork run on a fresh clone, each step with a time limit; Appendix B scans

## Phase 2 — The record

- [x] New-finding issues filed, one a lane; a private advisory for a security hole
- [x] `docs/internal/audits/saas-readiness/audit-2026-12-28.md`, sections 1 to 10
- [x] `FINAL-AUDIT-SUMMARY.md`, the audit `README.md`, `SAAS-BASE-CHECKLIST.md`, and
      `docs/tutorials/fork-and-rebrand.md` where it names a run
- [x] Review of the record, then fixes
- [x] A search of the diff, the PR body and the issue drafts finds no private detail
- [ ] Commit, push, pull request into `dev` with `Closes #548`; its checks reported
- [ ] `ra28-*` containers, clones and the worktree removed, by name
- [ ] After the merge: D-03's comments

## Discovered

- [x] Found: `npm test` needs `jq`, which the Linux image lacks → in scope, D-04; filed as L30 in #549
- [x] Found: the contract gate fails now and then in this run's container → in scope, D-06; filed as L31 in #549
- [x] Found: L45 is a P2 in a gated category → in scope, D-05; filed in #550
- [x] Found: the telemetry test fails when another program takes its port → out of scope, filed as #553

## Acceptance

- [x] AC-1 — the audit file; `git diff --stat` against `ecc1c73b`
- [x] AC-2 — the audit's header
- [x] AC-3 — D-01, approved on 2026-12-28; § 3
- [x] AC-4 — § 3 item 2; § 7's drivers
- [x] AC-5 — § 4.1; § 4.3
- [x] AC-6 — § 4.2
- [x] AC-7 — §§ 4.2 and 4.3
- [x] AC-8 — § 4.3
- [x] AC-9 — the header; § 6
- [x] AC-10 — § 7
- [x] AC-11 — § 2
- [x] AC-12 — the three files
- [ ] AC-13 — the issues and advisories exist; the comments come after the merge

## Gates

On the branch, which changes Markdown only, on Node 24 after `npm ci`:

- [x] typecheck — exit 0
- [x] lint — exit 0
- [x] format — exit 0
- [x] tests — unit exit 0 (3376 passed); integration exit 1 (7 failed, #553), then exit 0 twice, alone (975 passed)
- [x] build — exit 0
- [x] OpenAPI — exit 0
- [ ] security delta — skipped unless a dependency changes; run on the evidence commit
- [ ] image smoke — skipped unless the image changes; run on the evidence commit
