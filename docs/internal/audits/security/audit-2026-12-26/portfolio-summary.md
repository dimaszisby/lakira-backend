# Security Audit Portfolio Summary - 2026-12-26

- Audience: External reviewers / portfolio evaluators

## Executive Summary

- Scope completed: 34 controls over the code, the dependencies, the workflows and the runtime settings
- Standards baseline: OWASP ASVS 4.0.3 L2, OWASP Top 10 2021, NIST SSDF
- Headline outcome: 21 controls pass, 9 pass in part, and 4 are withheld until their findings are fixed

## Controls and Coverage

- Control domains assessed: all 13 of the master checklist
- Automated checks executed: 2,964 unit and 872 integration tests, 1,492 live checks against a local API, and
  four outside scanners
- Evidence quality statement: three reviewers read the code, and each finding was checked again by the lead of
  the run. Load was not tested

## Findings Overview (Sanitized)

| Severity | Count | Status Summary                      |
| -------- | ----- | ----------------------------------- |
| Critical | 0     | None                                |
| High     | 1     | Fixed during the run                |
| Medium   | 3     | Fixed since the run                 |
| Low      | 10    | Two fixed since the run, eight open |

## Remediation Posture

- Critical/high closure status: the one High finding was fixed before the run closed
- Exception usage summary: none
- Follow-up roadmap: `remediation-plan.md`

## Notes on Redaction

This summary intentionally excludes:

- Secret values and internal credentials.
- The details of findings that are not fixed yet.
- Infrastructure internals that increase attack surface disclosure.

## Definition of Done

- Summary is accurate, sanitized, and traceable to internal artifacts.
