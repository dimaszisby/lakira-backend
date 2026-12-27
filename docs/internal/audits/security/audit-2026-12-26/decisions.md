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
- Consequences: the record describes `debadeb`, except for this one finding. Staging runs the fix since 2026-12-26.
  Its row stays private: see ADR-006.
- Related finding IDs: `SEC-20261226-001`

## ADR-005 - A fix after the run changes the finding, not the control (Accepted 2026-12-26)

- Context: the three Medium findings and six of the Low were fixed after the run closed. The record describes
  `debadeb`.
- Decision: a finding's status, its remediation row and the counts follow the fix. A control keeps the result
  this run gave it, until the next run tests it again.
- Consequences: every `Partial` and `Withheld` control stays so. Staging runs the fix of `SEC-20261226-002` since
  2026-12-26. Its row stays private: see ADR-006.
- Related finding IDs: `SEC-20261226-002`, `SEC-20261226-005`, `SEC-20261226-006`, `SEC-20261226-008`,
  `SEC-20261226-009`, `SEC-20261226-010`, `SEC-20261226-011`, `SEC-20261226-013`, `SEC-20261226-014`

## ADR-006 - The four private rows are written out together (Accepted 2026-12-27)

- Context: `SEC-20261226-001` and `SEC-20261226-002` are fixed, and staging runs both fixes. A row that is written out
  is linked from a control, and four controls are `Withheld` for four private findings.
- Decision: the four rows and the four controls stay as they are until `SEC-20261226-003` and `SEC-20261226-004` are
  fixed too.
- Consequences: until then, `docs/explanation/decisions/` says what the two fixed ones were: ADR-0143 and ADR-0144.
  Done on 2026-12-27: see ADR-007.
- Related finding IDs: `SEC-20261226-001`, `SEC-20261226-002`, `SEC-20261226-003`, `SEC-20261226-004`

## ADR-007 - The four private rows are written out (Accepted 2026-12-27)

- Context: `SEC-20261226-003` and `SEC-20261226-004` are fixed in #525, and staging runs all four fixes.
- Decision: the four rows, their remediation and their four controls show everything. Each control gets the result
  that this run gave it on `debadeb`, `Partial`, as ADR-005 asks, and not the one that the fix would give.
- Consequences: no row of this run is private and no control is `Withheld`. ADR-004, ADR-005 and ADR-006 say why the
  rows were private until now. Whether the four advisories are published is for the owner to decide.
- Related finding IDs: `SEC-20261226-001`, `SEC-20261226-002`, `SEC-20261226-003`, `SEC-20261226-004`

## Definition of Done

- All material risk, scope, or exception decisions are logged here.
