# Security audit procedure — Checklist

## Phase 1 — The procedure

- [x] `.claude/skills/security-gate/SKILL.md` — today's skill, moved
- [x] `.claude/skills/security-audit/SKILL.md` — start, plan, assess, record, close
- [x] `docs/reference/security/security-audit-master-checklist.md` — 8 new controls, 4 chapters corrected
- [x] `docs/reference/security/control-catalog-asvs-ssdf.md` — the same
- [x] `docs/how-to/security/test-the-security-controls.md` — test steps by control id
- [x] `scripts/security/audit-target.ts` — the refusals the seed and the probes share
- [x] `scripts/security/seed-audit.ts` and `npm run security:audit:seed`
- [x] `scripts/security/audit-probes.ts`, `scripts/security/probes/` and `npm run security:audit:probe`
- [x] `scripts/security/init-audit-doc-kit.mjs` — the run's checklist and matrix from the master checklist
- [x] `__tests__/unit/security/security-framework.validation.test.ts` — the newest completed run; checklist
      against catalog; every control of a completed run has a status and evidence
- [x] `evidence-standard.md`, `risk-scoring-model.md`, the run templates — the rules for a finding
- [x] `run-a-security-audit.md`, `release-delta-sop.md`, `docs/how-to/security/README.md`,
      `docs/reference/commands.md`

## Phase 2 — The audit

- [ ] The run package, its plan first
- [ ] Gates, reviewers, probes, outside tools
- [ ] Findings: advisories, then the list the owner confirms, then issues
- [ ] The index: the new row, and the 2026-05-18 row says it was not carried out
- [ ] Steps for the controls that have none yet

## Discovered

- The catalog had 13 of the 26 controls, one for each domain. It now has all 34, and the framework test compares
  the two documents row by row.
- A finding's domain, or a control that links to it, gives a private hole's place away. So such a control is
  `Withheld`, and the row shows an id, a severity, a status and the advisory (D-02).
- Breaking each protection in a copy showed three checks that could not fail. `address` read "every request
  refused" as "not limited", `prototype` sent keys that this version of Express no longer reads, and `tenants`
  took an empty list for a safe one. All are corrected, and fail on the broken copies.
- `enumeration` first compared answers that were all 429. It now stops when one is limited.
- GuardDog answers `"issues": 0` for a package it could not read. The step says to look at `errors`.
- A fork that starts its first run failed the framework test until the run was completed. The checks of the
  current run now wait for a completed one.

## Acceptance

- [x] AC-1
- [x] AC-2
- [x] AC-3 — `audit-target.test.ts`, and both commands refused a remote address when run
- [x] AC-4 — 22 breaks over the six probes, each reported by its probe
- [x] AC-5 — in this repository, in a fork, and in a fork whose first run is in progress
- [ ] AC-6
- [ ] AC-7
- [ ] AC-8

## Gates

Part 1:

- [x] typecheck
- [x] lint
- [x] format
- [x] tests — 2,964 unit and 872 integration, with coverage
- [x] build
- [x] OpenAPI
- [x] security framework, security delta

Part 2:

- [ ] every gate, in the fresh clone
