# Security Audit Decisions - 2026-12-26

## ADR-001 - Load is not tested in this run (Accepted 2026-12-26)

- Context: a load test needs a machine to itself and a stop condition. This run had other tests beside it, which
  slowed each other.
- Decision: the owner chose to leave it to a task of its own.
- Consequences: no figure in this run says how much the API can carry.
- Related finding IDs: none

## ADR-002 - `SEC-20261226-013` is Low, where the matrix gives Medium (Accepted 2026-12-26)

- Context: the package reports at every install, so its likelihood is High, and High with Low impact is Medium.
- Decision: Low. It sends the platform and a hash, and no secret.
- Options considered: Medium by the matrix, which would rank it with a gate that can be passed unseen.
- Related finding IDs: `SEC-20261226-013`

## ADR-003 - What this run corrected in the procedure (Accepted 2026-12-26)

- **`LC-ABUSE-03` did not say which protection to remove.** The first try removed a lock the case does not
  rest on, and its test still passed. The steps now name each one.
- **23 controls had no steps.** They have them now.
- **The scans and the test suites ran together.** One test timed out. The steps say to run them apart.
- **gitleaks took 13 minutes** once the closed pull requests were fetched. The steps say so.

## ADR-004 - The High finding is fixed before the run closes (Accepted 2026-12-26)

- Context: the framework does not let a run close with a High finding open, unless an exception with an end date
  is recorded.
- Decision: the owner chose the fix, merged in #511.
- Consequences: the record describes `debadeb`, except for this one finding. Its row stays private until staging runs
  the fix.
- Related finding IDs: `SEC-20261226-001`

## ADR-005 - A fix after the run changes the finding, not the control (Accepted 2026-12-26)

- Context: the three Medium findings and two of the Low were fixed after the run closed. The record describes
  `debadeb`.
- Decision: a finding's status, its remediation row and the counts follow the fix. A control keeps the result
  this run gave it, until the next run tests it again.
- Consequences: `LC-AUTH-01`, `LC-INPUT-01`, `LC-CICD-02` and `LC-CICD-03` stay `Partial`. The row of
  `SEC-20261226-002` stays private until staging runs the fix, as for `SEC-20261226-001`.
- Related finding IDs: `SEC-20261226-002`, `SEC-20261226-005`, `SEC-20261226-006`, `SEC-20261226-009`,
  `SEC-20261226-010`

## Definition of Done

- All material risk, scope, or exception decisions are logged here.
