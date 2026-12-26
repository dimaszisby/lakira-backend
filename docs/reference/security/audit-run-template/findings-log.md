# Findings Log - {{AUDIT_DATE}}

- Generated (UTC): {{GENERATED_AT_UTC}}

Use this required schema for each finding.

**This file is public.** A finding that can be used against the API or a deployment, and is not fixed yet, shows
its `finding_id`, `severity`, `status` and, in `evidence_refs`, `private: GHSA-…`. Every other column says
`private`, and no control links to it. See `docs/reference/security/evidence-standard.md` § What is public.

| finding_id                     | title | domain | severity | cvss | likelihood | impact | business_risk | owasp_asvs_ref | owasp_top10_ref | nist_ssdf_ref | cwe_ref | affected_assets | entry_points | evidence_refs | repro_steps | status | owner | sla_due_date | target_fix_version | verified_date | notes |
| ------------------------------ | ----- | ------ | -------- | ---- | ---------- | ------ | ------------- | -------------- | --------------- | ------------- | ------- | --------------- | ------------ | ------------- | ----------- | ------ | ----- | ------------ | ------------------ | ------------- | ----- |
| SEC-{{AUDIT_DATE_COMPACT}}-001 |       |        |          |      |            |        |               |                |                 |               |         |                 |              |               |             | Open   |       |              |                    |               |       |

## Definition of Done

- Required columns are fully populated for every finding.
- Findings link to threat scenarios, controls, and remediation items, except a private one.
