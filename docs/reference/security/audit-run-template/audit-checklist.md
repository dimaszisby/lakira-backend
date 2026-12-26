# Security Audit Checklist - {{AUDIT_DATE}}

- Generated (UTC): {{GENERATED_AT_UTC}}
- Controls: {{CONTROL_COUNT}}

One row for each control of `docs/reference/security/security-audit-master-checklist.md`, as it was on that
day. A row is never removed: a control that does not apply says so, and why.

Status is one of `Pass`, `Partial`, `Fail`, `Not applicable` or `Withheld`. The last is for a control whose
result would point at a private finding: its evidence says `private`, and nothing else. How to test a control
is in `docs/how-to/security/test-the-security-controls.md`.

| Status             | Control ID | Control | Evidence Ref | Notes |
| ------------------ | ---------- | ------- | ------------ | ----- |
| {{CHECKLIST_ROWS}} |            |         |              |       |

## Definition of Done

- Every required control has a status and evidence reference.
- Each `Partial` or `Fail` has at least one finding in `findings-log.md`.
