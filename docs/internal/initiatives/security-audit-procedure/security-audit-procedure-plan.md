# Security audit procedure — Plan

- **Status:** Approved (by the owner, 2026-12-26)
- **Appetite:** 3 days. Past that, cut the carried low findings of the audit, never a control
- **Date:** 2026-12-26

## Context and goals

The security framework asks for a full audit every quarter. The last one ran on 2026-02-18. The one for
2026-05-18 was filled in ahead of time and never carried out. Three gaps make an audit expensive (#349):

- Nothing says how to test a control. The `security-audit` skill runs two scripts that CI already runs.
- Eight kinds of bug have no control.
- The framework's test checks one old run by name, so a new run's records are never checked.

Planning found four more:

- The findings log asks for steps to reproduce, in a public repository.
- Four controls cite the wrong chapter of ASVS 4.0.3: `LC-LOG-01`, `LC-LOG-02`, `LC-IR-01`, `LC-ABUSE-01`.
- The run template lists 12 of the 26 controls. The last completed run covered 16.
- GitHub's secret scanning is off for this repository. The owner turns it on.

When this lands, an audit is started with one command, every control is in it, and each new control has test
steps. The first audit then runs with it.

## Acceptance criteria

- **AC-1** — Today's skill is `.claude/skills/security-gate/`, unchanged. `security-audit` drives a dated run
  and restates no control. _Why:_ #349; a second copy of the controls drifts.
- **AC-2** — All 34 controls are in the master checklist and the control catalog, each with its method,
  evidence, severity and mapping. _Why:_ #349.
- **AC-3** — The seed and the probes refuse an address that is not this machine, and the probes a database the
  seed did not create, shown by tests. _Why:_ #349; a probe writes and deletes.
- **AC-4** — Every probe has been seen to fail on code broken for it. _Why:_ a probe that cannot fail proves
  nothing.
- **AC-5** — The framework test follows the newest completed run of the index, and passes in a fork, which has
  none. _Why:_ #349.
- **AC-6** — In the audit, every control has a status and evidence, and each failed one a finding. _Why:_ the
  master checklist's Definition of Done.
- **AC-7** — No public file, commit, issue or pull request describes an unfixed hole. _Why:_ `workflow.md`
  § Bugs; `SECURITY.md`.
- **AC-8** — Every other finding has an issue the owner confirmed, labelled as D-01 says. _Why:_ #349.

AC-1 to AC-5 are part 1. AC-6 to AC-8 are part 2, which closes #349.

## Open questions

None.

## Out of scope

- Fixing what the audit finds.
- Newer versions of ASVS, the Top 10 or SSDF.
- Running the probes or the outside tools in CI. Decided after the audit shows how long they take.
- Testing staging or production.
- The `security-reviewer` agent.

## Decisions expected

- D-01: severity to priority. D-02: where a finding is written. D-03: the seed as a script.
- D-04: what is probed live, and what an existing test proves.

No ADR: this changes how security is checked, not how the system is built.

## Phases

### Phase 1 — The procedure

The skill, the controls, the test steps, the seed, the probes, the run package filled from the checklist, the
framework test, the rules for a finding, the guides. One pull request. Then a stop.

### Phase 2 — The audit

A run package, `docs/internal/audits/security/audit-<date>/`, made on the first day. A fresh clone, throwaway
services, three reviewers with fresh context, the probes, four outside tools run by hand. Its plan and
decisions live in the package. A step of the procedure that proves wrong or missing is fixed in the same pull
request.

## Risks and trade-offs

- **A probe that finds nothing because it sends the wrong thing.** Each foreign call has a control: the same
  call by the owner must succeed.
- **Outside tools.** Harmful releases of Trivy were published in March 2026. Each tool is fixed to an exact
  version at least a week old, and runs with no password or token within reach.
- **The auditor wrote many of the fixes.** Three reviewers judge the controls without this session's opinion.

## Security and data

The seed creates a database of its own and deletes none. Its passwords and token secret are random, and stay
in `tmp/security/`, which git ignores. A finding that can be used against the API goes to a private advisory.

## References

- `docs/reference/security/`, `docs/how-to/security/`, #349, #308, #309
