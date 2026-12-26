# Remediation Plan - 2026-12-26

- Generated (UTC): 2026-12-26T06:57:27.106Z

| remediation_id | finding_id       | action                                                                                                       | owner            | priority | target_date | status  | verification_evidence |
| -------------- | ---------------- | ------------------------------------------------------------------------------------------------------------ | ---------------- | -------- | ----------- | ------- | --------------------- |
| REM-001        | SEC-20261226-001 | private                                                                                                      | private          | High     | private     | Done    | #511                  |
| REM-002        | SEC-20261226-002 | private                                                                                                      | private          | Medium   | private     | Planned | private               |
| REM-003        | SEC-20261226-003 | private                                                                                                      | private          | Low      | private     | Planned | private               |
| REM-004        | SEC-20261226-004 | private                                                                                                      | private          | Low      | private     | Planned | private               |
| REM-005        | SEC-20261226-005 | Fail the check when the audit has an error or no `metadata`, and the gate when a report has no findings list | Repository owner | Medium   | 2027-01-25  | Planned | Tracked in #506       |
| REM-006        | SEC-20261226-006 | Give each secret to the one step that uses it, drop `JWT_SECRET`, and pin actions by commit                  | Repository owner | Medium   | 2027-01-25  | Planned | Tracked in #507       |
| REM-007        | SEC-20261226-007 | Turn the three on, and make the default workflow token read-only                                             | Repository owner | Low      | 2027-03-26  | Planned | Tracked in #508       |
| REM-008        | SEC-20261226-008 | Refuse the dummy routes in production, and warn about clear text                                             | Repository owner | Low      | 2027-03-26  | Planned | Tracked in #510       |
| REM-009        | SEC-20261226-009 | Give the address rule the model's limits                                                                     | Repository owner | Low      | 2027-03-26  | Planned | Tracked in #509       |
| REM-010        | SEC-20261226-010 | Lower-case an id before it becomes a cache key                                                               | Repository owner | Low      | 2027-03-26  | Planned | Tracked in #509       |
| REM-011        | SEC-20261226-011 | Test the parsed default, not the text                                                                        | Repository owner | Low      | 2027-03-26  | Planned | Tracked in #510       |
| REM-012        | SEC-20261226-012 | Create the `production` environment with a reviewer, before the first deploy                                 | Repository owner | Low      | 2027-03-26  | Planned | Tracked in #508       |
| REM-013        | SEC-20261226-013 | Turn Scarf off in `package.json`, and correct the comment                                                    | Repository owner | Low      | 2027-03-26  | Planned | Tracked in #510       |
| REM-014        | SEC-20261226-014 | Remove npm from the runtime stage, update Alpine's packages, and pin the base by digest                      | Repository owner | Low      | 2027-03-26  | Planned | Tracked in #510       |

## SLA Targets

- Critical: mitigation plan within 24h
- High: mitigation plan within 7 days
- Medium: mitigation plan within 30 days
- Low: planned backlog within 90 days

## Definition of Done

- Every open finding has a remediation action, owner, and target date.
- Verified remediations include concrete evidence references.
