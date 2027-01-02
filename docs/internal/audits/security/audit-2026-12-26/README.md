# Security Audit Run - 2026-12-26

- Commit: `debadeb`
- Scope: the backend's code, dependencies, workflows and runtime settings
- Baseline: OWASP ASVS 4.0.3 L2, OWASP Top 10 2021, NIST SSDF
- Issue: #349

## Audit Status

- Current state: Completed
- Gate status: Pass

## Result

| Controls    | Count |
| ----------- | ----- |
| Pass        | 21    |
| Partial     | 13    |
| **Checked** | 34    |

The run found fourteen things: one High, three Medium and ten Low. The High one was fixed in #511 before the run
closed. The three Medium ones were fixed after it: `SEC-20261226-002` in #513, `SEC-20261226-005` for #506, and
`SEC-20261226-006` for #507. Eight Low ones were fixed too: `SEC-20261226-003` and `SEC-20261226-004` in #525,
`SEC-20261226-009` and `SEC-20261226-010` for #509, and `SEC-20261226-008`, `SEC-20261226-011`, `SEC-20261226-013` and
`SEC-20261226-014` for #510. The last two, `SEC-20261226-007` and `SEC-20261226-012`, were settings on GitHub: the owner
changed them on 2027-01-02, for #508. None is open.
The first four were private until staging ran their fixes, and are written out since: see `decisions.md`, ADR-007.
The ten others are in #506 to #510. No secret is in the git history, and no installed package is malicious.

## Gates

| Gate                                    | Where                  | Result                                  |
| --------------------------------------- | ---------------------- | --------------------------------------- |
| typecheck, lint, format, build, OpenAPI | A fresh clone          | Pass                                    |
| unit, with coverage                     | A fresh clone          | 2,964 passed                            |
| integration, with coverage              | A fresh clone          | 872 passed, one of them only when alone |
| security framework                      | A fresh clone          | 16 passed                               |
| security delta                          | A fresh clone          | Pass: 0 blocking, 2 moderate            |
| contract, image smoke, fork smoke       | CI, on the same commit | Pass                                    |

## Carried Over

- **From 2026-02-18:** nothing. Its eight findings were fixed.
- **From 2026-05-18:** nothing. That run was never carried out.
- **#308 and #309:** the fixes hold. See `SEC-20261226-015`.
- **`SECURITY.md` § Known gaps:** all seven still hold, each checked in the code or on the running API:

| Known gap                                                     | Checked by                                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------------- |
| The login lockout is per instance while Redis is down         | Redis stopped under a running API: the counts went on in its memory         |
| `REDIS_REQUIRED=true` restarts the API and its counts         | `src/config/zodEnv.ts`: still the default                                   |
| `hashEmail` has no salt                                       | `src/utils/email-hash.ts`                                                   |
| Most reads have only the app-wide limit                       | The four metric routers: no read has a limiter of its own                   |
| Registration and an email change tell that an address is used | Both still answer 409, as ADR-0099 and ADR-0111 accept                      |
| Access tokens carry no `iss` or `aud`                         | No code sets or reads either                                                |
| Behind the frontend, all users share one address's budget     | `src/shared/middleware/rate-limiter.ts`; the proxy's side was not looked at |

## Not Tested

- **Load.** It is left to a task of its own: see `decisions.md`.
- **Staging and production.** Staging's token secret and its `TRUST_PROXY` are for the owner to check.

## Artifact Index

- [Audit Plan](./audit-plan.md)
- [Audit Checklist](./audit-checklist.md)
- [Threat Model](./threat-model.md)
- [Control Matrix](./control-matrix.md)
- [Findings Log](./findings-log.md)
- [Remediation Plan](./remediation-plan.md)
- [Decisions](./decisions.md)
- [Incidents](./incidents.md)
- [Metrics Tracker](./metrics-tracker.md)
- [Portfolio Summary](./portfolio-summary.md)

## Definition of Done

- All required artifacts are present and updated.
- Findings/remediation/gate status are internally consistent.
