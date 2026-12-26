# Security Audit Plan - 2026-12-26

- Commit: `debadeb` (`dev`, 2026-12-26)
- Issue: #349. The procedure this run follows was built in its first part (#505); its kit is
  [`security-audit-procedure`](../../../initiatives/security-audit-procedure/README.md)
- Scope: the backend's code, dependencies, workflows and runtime settings
- Baseline: OWASP ASVS 4.0.3 L2, OWASP Top 10 2021, NIST SSDF

## Objectives

1. Give each of the 34 controls a status with evidence.
2. Test the fixes for #308 and #309, and look again at the seven known gaps of `SECURITY.md`.
3. Try the procedure for the first time, and correct each step that is wrong or missing.

## In Scope

- The API and the job worker, tested on one machine against a seeded database
- The packages, the production image, the workflows, and the git history with closed pull requests
- The repository's own settings on GitHub, read and not changed

## Out of Scope

- Staging and production. The seed and the probes refuse any address that is not loopback
- The frontend
- Fixing what is found: each finding is a task of its own
- Newer versions of the baselines

## Who Does What

| Who             | Controls                                                                  | Count |
| --------------- | ------------------------------------------------------------------------- | ----- |
| Reviewer 1      | `LC-AUTH-*`, `LC-SESSION-01`, `LC-ABUSE-*`                                | 8     |
| Reviewer 2      | `LC-AUTHZ-*`, `LC-INPUT-*`, `LC-API-*`, `LC-LOG-*`                        | 10    |
| Reviewer 3      | `LC-DATA-*`, `LC-SCA-*`, `LC-CICD-*`, `LC-RUNTIME-*`                      | 12    |
| Lead of the run | `LC-ARCH-*`, `LC-IR-*`, every test, every tool, and a check of each claim | 4     |

The reviewers read the code and run nothing. They were given the controls, the test steps and `SECURITY.md`,
not the earlier audits. A claim counts once the lead has confirmed it against the running API or the code.

## Tools

Nothing is added to `package.json` or to CI. Each tool first had to report something planted.

| Tool                           | Version | Released   | Looks at                                 | How it runs                                                                             |
| ------------------------------ | ------- | ---------- | ---------------------------------------- | --------------------------------------------------------------------------------------- |
| `npm run security:audit:probe` | commit  | -          | The running API                          | Against a database `security:audit:seed` made                                           |
| gitleaks                       | 8.30.1  | 2026-03-21 | Every commit, closed pull requests too   | Locally, secrets redacted                                                               |
| GuardDog                       | 3.2.0   | 2026-08-12 | Production packages, direct dev packages | `ghcr.io/datadog/guarddog:v3.2.0`, no network                                           |
| Trivy                          | 0.76.2  | 2026-11-05 | The production image                     | `aquasec/trivy@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb` |
| zizmor                         | 1.33.1  | 2026-11-22 | The workflows and actions                | `uvx`, offline, no token                                                                |

## Acceptance Criteria

- Each control has a status and evidence, and each `Partial` or `Fail` has a finding.
- A finding that can be used and is not fixed is in a private advisory, and only its id, severity and status are
  here.
- Every other finding is covered by an issue the owner confirmed.

## Definition of Done

- Plan sections fully populated for the current run.
- Scope and acceptance criteria align with `audit-checklist.md` and `findings-log.md`.
