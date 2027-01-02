# Security Exceptions Policy

## Purpose

Allow temporary risk acceptance in controlled cases without losing traceability or creating indefinite exposure.

## When Exceptions Are Allowed

- No immediate fix is available without high release risk.
- Upstream dependency fix is not yet released.
- A compensating control reduces immediate exploitability.

Exceptions are not allowed for convenience-only deferrals.

## Where An Exception Is Recorded

| Finding                    | Place                                                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| An advisory for a package  | [`accepted-findings.json`](./accepted-findings.json), always. An audit that is running links to it from its `decisions.md` |
| Anything else, in an audit | `decisions.md` of that run                                                                                                 |
| Anything else, outside one | The issue that tracks it, or its private advisory when it is not public (`SECURITY.md`)                                    |

Claude never adds an entry to the list, or gives one new dates, unless the owner has approved that entry.

## Required Exception Fields

One entry of the list covers one advisory in one package (ADR-0163).

| Field                        | In `accepted-findings.json`                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| Finding ID                   | `advisory`, its GHSA id, and `package`, the one that has the hole. Not a package that only brings it in |
| Severity                     | `severity`: `high`, `medium` or `low`, as the advisory has it on that day                               |
| Business justification       | `justification`                                                                                         |
| Compensating controls        | `compensatingControls`, and when they were checked                                                      |
| Approver (owner)             | `approvedBy`: a role or a GitHub login, never a person's name. The repository is public                 |
| Approved date (UTC)          | `approvedAtUtc`, as `YYYY-MM-DD`                                                                        |
| Review checkpoint date (UTC) | `reviewAtUtc`                                                                                           |
| Expiry date (UTC)            | `expiresAtUtc`. The entry ends as this day begins                                                       |
| The issue that follows it up | `issue`, its number. Optional                                                                           |

## Approval Matrix

- Critical: Engineering lead + product owner + explicit incident note. The gate blocks it even so.
- High: Engineering lead approval required.
- Medium/Low: Backend owner approval required.

## Expiry Rules

- Mandatory expiry for every exception.
- Maximum validity: 90 days from the approval.
- Renewal requires re-approval and updated rationale: new dates, and a new look at the compensating controls.
- An entry is deleted once the fix is in.

## CI Gate Interaction

A High in a package passes the gate only if, for every High advisory behind it:

- the list has an entry for that advisory in that package, approved as a High
- its expiry date is in the future, and at most 90 days after its approval

| Case                                                        | The gate                                            |
| ----------------------------------------------------------- | --------------------------------------------------- |
| A Critical                                                  | Blocks, listed or not                               |
| A new advisory for a package that has an entry              | Blocks, and names the advisory                      |
| Accepted as a Medium, and raised to High since              | Blocks                                              |
| A package that is vulnerable only through an accepted one   | Passes with that one's entry                        |
| An expired High                                             | Blocks: it is an unresolved finding again           |
| An expired Medium or Low                                    | Prints a warning. Those never block                 |
| An entry with a field missing, no real date, or there twice | The check stops and names it, and nothing is passed |
| A High from our own rules (`AUTO-CFG-*`, `AUTO-AUTHZ-*`)    | Blocks. It is fixed, never accepted                 |

## Audit Logging Rules

- Link exception entries from `findings-log.md` and `remediation-plan.md`.
- Portfolio summaries must mention exception counts, not sensitive technical detail.
