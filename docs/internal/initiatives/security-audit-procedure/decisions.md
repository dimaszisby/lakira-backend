# Security audit procedure — Decisions

## D-01 — Critical and High are P1, Medium is P2, Low is P3

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-26

**Context.** The security framework grades a finding Critical, High, Medium or Low. The issue tracker has P1,
P2 and P3, and no page said how one becomes the other.
**Decision.** Critical and High are `sev:P1`, Medium is `sev:P2`, Low is `sev:P3`. The owner hears about a
Critical or High at once, so it does not wait for its rank.
**Options considered.** High as P2: rejected, it would rank a hole the CI gate blocks beside a missing metric.
A label for each grade: rejected, the ranking rule knows three severities.
**Consequences.** The two private advisories of the 2026-12-23 run already follow it: medium was graded P2 and
low P3.

## D-02 — A finding that can be used against the API is never written in public before its fix

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-26

**Context.** This repository is public. The findings log has a column for steps to reproduce, and #349 asks
for an issue per finding. `workflow.md` § Bugs sends a security hole to a private advisory.
**Decision.** Such a finding goes to the owner and a private advisory. The public record holds its id,
severity and status, and the advisory's id. The control it came from is `Withheld`, and nothing links the two:
a control's name says where to look. Any other finding is written in full and gets an issue.
**Options considered.** Publish the log only after every fix: rejected, the record of a run would wait weeks
for its slowest fix. Leave the log vague for every finding: rejected, a missing control on a workflow is
readable in the workflow.
**Consequences.** The log is less useful to a reader until the fix is merged. The detail may be added then. The
framework test fails when a private finding's row shows more than it may.

## D-03 — The seed is a script, and creates a database of its own

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-26

**Context.** #349 left it open: a script, or API calls the skill makes itself.
**Decision.** A script. It creates a new database on this machine, migrates it, and adds two organizations with
an owner, an admin and a member in each. It drops nothing, and never writes to a database that exists.
**Options considered.** API calls: rejected, there is no route that verifies an address without its email, and
the probes need to compare rows. The contract seed: rejected, it empties the tables of the database it is given,
and has one role in its second organization.
**Consequences.** Each run leaves a database behind, in a container the tester throws away.

## D-04 — A race is proved by the integration tests, and is not probed again

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-26

**Context.** #349 asks for concurrent requests against the reset, verify and invite links, refresh rotation and
the lockout counter. Since it was written, the fixes of #386, #389 and #392 added tests that send such requests.
**Decision.** The test steps name those tests. The probes cover what no test does against a running server: the
tenant matrix, roles, prototype pollution, whether an answer gives an account away, the client's address, and a
guessable token secret.
**Options considered.** Probe the races too: rejected, the links are only in emails, and the tests hold the
database at the moment that matters, which a probe can only hope to hit.
**Consequences.** A race is checked on every pull request, not once a quarter.
