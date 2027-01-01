# Security Audit Index

This index tracks all Lakira backend security audit runs and their follow-up status.

## Audit Runs

| Audit Date | Folder                                           | Type                             | Status                 | Highlights                                                                                                                                                  |
| ---------- | ------------------------------------------------ | -------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2025-11-21 | `docs/internal/audits/security/audit-2025-11-21` | Baseline + feature deep dive     | Completed (historical) | Identified and documented major authz, API surface, and config hardening issues; multiple mitigations captured in control matrix.                           |
| 2026-02-18 | `docs/internal/audits/security/audit-2026-02-18` | Framework-driven full audit (v1) | Completed              | Introduced reusable framework/templates/scripts, executed delta checks, and closed in-cycle findings with passing soft-gate.                                |
| 2026-05-18 | `docs/internal/audits/security/audit-2026-05-18` | Framework-driven quarterly audit | Not carried out        | A package filled in ahead of time on 2026-02-18. No audit ran on this date; the next was 2026-12-26                                                         |
| 2026-12-26 | `docs/internal/audits/security/audit-2026-12-26` | Framework-driven full audit      | Completed              | First run by the procedure of #349. 34 controls checked: one High finding, fixed in #511, three Medium, fixed since, and ten Low, eight of them fixed since |

## Cadence Policy

- Full security audit every quarter.
- Delta check required before production releases. Its result goes in the release pull request, not in this folder.
- Additional delta audit after security incidents or major architecture shifts.

## Maintenance Expectations

- Update framework docs when controls, standards mappings, or gate policy changes.
- Keep findings/remediation status current for active audit runs.
- Record security exceptions with expiry and approval in the run-level `decisions.md`.
- Carry unresolved medium/low findings into subsequent cycles with explicit target dates.
