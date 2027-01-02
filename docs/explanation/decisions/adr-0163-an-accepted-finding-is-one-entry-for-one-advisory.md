# ADR-0163 — An accepted finding is one entry, for one advisory, with an end date

- **Status:** Accepted
- **Date:** 2027-01-02
- **Related:** issue #586. The scan the gate reads is the one #506 made strict
- **Origin:** found in #585, and the plan the owner approved on 2027-01-02

---

## Context

The security gate blocks every pull request and release while a shipped package has a High or Critical finding.
[`security-exceptions-policy.md`](../../reference/security/security-exceptions-policy.md) lets a High be accepted for at most
90 days, and `evaluate-gate.mjs` passed a finding whose status is `accepted`. Nothing could give it that status: the delta
check wrote `open` for every finding. So a High with no fix yet would have stopped all work, whatever was decided.

The policy also kept an exception in the `decisions.md` of an audit run. Outside an audit there is none.

## Decision

1. **The accepted findings are one committed file,**
   [`accepted-findings.json`](../../reference/security/accepted-findings.json). The delta check reads it, and the gate judges
   what it matched.
2. **An entry covers one advisory in one package,** and holds every field the policy asks for. A new advisory for the same
   package blocks. So does one that was accepted as a Medium and raised to High since.
3. **A package that is vulnerable only through another needs no entry of its own.** Its finding is accepted when every
   advisory behind it, as severe as the finding, is accepted.
4. **The gate judges the dates and the severity.** The 90 days count from the approval. A Critical is never let through.
5. **What can't be read or matched counts as not accepted.** An incomplete entry stops the check, and so do a date that is none
   and an advisory listed twice.
6. **A fork starts with an empty list.** An acceptance is the decision of whoever owns the app.

## Options considered

- **One entry for a package.** It is shorter, and it would also accept the next hole in that package, which nobody has looked at.
- **One entry for each package npm names.** One hole in `glob` shows up as three findings, two of them Sentry's. Three entries
  would say the same, and a new parent would block for nothing.
- **Count the 90 days from today only,** as the gate did. An entry for two years would block at first, and start to pass by
  itself 90 days before its end.
- **Lower the severity the gate blocks, or turn the gate off for a while.** Either lets every other High through as well.
- **npm's own way to silence an advisory.** `npm audit` has none.

## Consequences

- **Accepting a finding is a pull request,** so it has a reviewer and a history. Whoever merges it accepts the risk.
- **On the day an entry for a High ends, every pull request blocks.** That is meant: fix it, or approve it again with new dates.
- **An ended Medium or Low only warns,** in the gate's output. Those never block.
- **A finding of our own rules can't be accepted,** such as TLS turned off for the database. It is our code, and can be fixed.
- **The list covers what `npm audit` sees in the shipped packages.** Dependabot's alerts stay open on GitHub.
