# SaaS Base Checklist

**Audit date:** 2026-11-29 (four independent graders on Opus from a session that wrote none of the window, fork dry-run, live reproductions and full re-grade, on Node 24)
**Full audit:** [`docs/internal/audits/saas-readiness/audit-2026-11-29.md`](docs/internal/audits/saas-readiness/audit-2026-11-29.md)
**Closeout summary:** [`docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`](docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
**Kit overview:** [`docs/internal/audits/saas-readiness/README.md`](docs/internal/audits/saas-readiness/README.md)
**Verdict authority:** ADR-001 and ADR-008 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)

## Verdict

> **GOLD WITH CAVEATS — ADR-001 passes on every criterion. Clean GOLD is not restated: X62 is open
> at P3.** The run confirms the two account-security fixes that put the base below the gate on
> 2026-11-14: a password reset or change now ends every other session (**Y6**), and the email and
> the password change only through routes that ask for the current password, a new address
> confirmed from its own inbox (**Y7**). Both are graded closed and reproduced, and category 1 is
> back at 83%. Every caveat C1 to C6 holds closed on its named routes. **X62** is narrowed to the
> API process: the worker runs no more jobs than its pool, but an email the API sends itself holds
> a pooled connection for the send, so many sends at once with a slow provider push other requests
> past the pool's 60 s acquire timeout. No P0, no P1, no cross-tenant exposure. Two new P2 findings
> are open, Z22 and Z40.

## Fork-ready exit criteria

A repo is fork-ready only when **all four** hold (see ADR-001 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)):

| #   | Criterion                                                                                                                       | Status (2026-11-29)                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Zero P0 gaps remaining                                                                                                          | Yes                                                                                                                                                                                         |
| 2   | All six empirical commands green (`typecheck`, `lint`, `format:check`, `test`, `security:delta:check`, `docs:openapi:generate`) | Yes, on Node 24 on the macOS host and in a CI-like container, and in CI; each machine's first `npm test` failed for a cause in the audit's own environment, judged by the owner (audit § 2) |
| 3   | Categories 1 (Auth), 4 (Security), 6 (DX), 7 (Testing), 8 (CI/CD), 11 (Forkability) at ≥80% (pass)                              | Yes: 83%, 88%, 100%, 100%, 92%, 92%                                                                                                                                                         |
| 4   | `LICENSE` and `.env.example` present at repo root                                                                               | Yes                                                                                                                                                                                         |

**All four hold.** Clean GOLD waits on X62 alone.

## Scorecard (re-graded 2026-11-29)

Partial counts half toward a category's score.

| Category                                | Pass   | Partial | Fail  | N/A   |
| --------------------------------------- | ------ | ------- | ----- | ----- |
| 1. Authentication & Authorization       | 5      | 0       | 1     | 0     |
| 2. API Design & Contracts               | 6      | 0       | 0     | 0     |
| 3. Database Layer                       | 2      | 3       | 0     | 0     |
| 4. Security                             | 6      | 2       | 0     | 0     |
| 5. Error Handling & Observability       | 4      | 1       | 1     | 0     |
| 6. Developer Experience & Onboarding    | 6      | 0       | 0     | 0     |
| 7. Testing                              | 6      | 0       | 0     | 0     |
| 8. CI/CD & Deployment                   | 5      | 1       | 0     | 0     |
| 9. Multi-Tenancy & SaaS-Specific        | 2      | 1       | 2     | 0     |
| 10. Code Architecture & Maintainability | 2      | 3       | 0     | 0     |
| 11. Forkability                         | 5      | 1       | 0     | 0     |
| **Total (65 items)**                    | **49** | **12**  | **4** | **0** |

**Severity counts (open):** P0 = **0**. P1 = **0**. P2: Z22 and Z40 (new), Y22's rest, Y63, Y64,
Y65 and Y67, plus X7 and #238 kept on purpose and N7. X62 is open at P3 and gates GOLD. The four
Fails are by-design deferrals: OAuth, APM, subscription/plan model, outbound webhooks.

## Empirical commands (2026-11-29, Node 24)

| Command                         | Result                                                                                                                                                                                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`             | exit 0                                                                                                                                                                                                                                         |
| `npm run lint`                  | exit 0                                                                                                                                                                                                                                         |
| `npm run format:check`          | exit 0                                                                                                                                                                                                                                         |
| `npm test`                      | exit 0 on the host rerun (unit 1992; integration 389, 8 skipped) and on runs 2 and 3 in a Linux container like CI's job (unit 1991, 1 skipped; integration 397). Each first run exit 1, for a cause in the audit's own environment (audit § 2) |
| `npm run security:delta:check`  | exit 0 (7 medium dependency findings; 0 high/critical)                                                                                                                                                                                         |
| `npm run docs:openapi:generate` | exit 0 (regenerated spec identical to committed)                                                                                                                                                                                               |

Also green: `build`, `docs:openapi:check`, `security:delta:gate`, `test:coverage` (thresholds
enforced), `docker:smoke`, `contract:local:gate` (1548 cases), and CI on `7b77763`. CI's contract
job runs the `quick` profile only (Z22).

## Top gaps — path to GOLD

1. **X62 · Queue (P3, gates GOLD)** — an email the API process sends itself holds a pooled
   connection for the send; twenty invites at once on a pool of two answered 500s at the acquire
   timeout. Reproduced. #310.
2. **Z40 · Multi-tenancy (P2)** — metric and category names are unique per user, not per
   organization: a member of two organizations cannot reuse a name in the second. Reproduced.
3. **Z22 · Contracts (P2)** — CI's contract job checks only the spec's examples, so a spec that
   admits what the API refuses (Y22's rest, P2) passes the merge gate.
4. **Y63, Y65, Y67 · Deployment (P2)** — nothing starts the built worker in CI or the image; a
   cancelled push can cut a deploy short and a failed hook passes; a Redis give-up exits outside
   the shutdown coordinator.
5. **Y64 · Deployment (P2)** — the production gate cannot be passed by a pull-request merge; waits
   on the owner. #316.

Closed and confirmed in the run of 2026-11-29: Y6, Y7, Y20, Y61, #351, #364 (Y11 and Y62 narrowed to P3), and
again C1 to C6, S1, S2 and X60. Full evidence (file:line) is in the
[dated audit](docs/internal/audits/saas-readiness/audit-2026-11-29.md).

## What's already strong (Pass-graded highlights)

- **Multi-tenancy:** `Organization` + `Membership`, `organizationId` on every domain table, repository-layer row isolation, tenant-scoped cache keys (ADR-0035), cross-org checks on every organization, invite and membership route. No cross-tenant read or write found on 2026-11-29; metric and category names are still unique per user (Z40).
- **Auth:** refresh-token family with single-use rotation + reuse-revocation, the cookie scoped to the auth routes; org-scoped RBAC via membership roles; Redis-backed login lockout; `TokenProvider.verify()` port. A password reset or change ends every other session, and credentials change only behind the current password (Y6, Y7 closed).
- **Production safety:** startup refuses production-unsafe switches in production and staging (ADR-0036, 0048, 0049, 0088, 0089), the database certificate is verified, and the image defaults `NODE_ENV=production` (ADR-0050).
- **Observability:** request-ID propagation via AsyncLocalStorage, across the queue too; logs to stdout with key-based redaction; Sentry in the API and the worker with every hook guarded and span attributes by allowlist (ADR-0091); `/api/v1/ready` DB+Redis readiness probe.
- **Contracts:** one documented error envelope for every error path, rate limits included (ADR-0057), OpenAPI generated from Zod and gated on both drift and validity, Schemathesis fuzzing of 45 operations, its exceptions named per operation (#364).
- **Queue:** a consumer cancelled on SIGTERM stops intake and drains; a job holds one connection; the worker runs no more jobs than its pool, and a channel the broker closes is reopened (ADR-0100, ADR-0102).
- **Forkability scaffolding:** `LICENSE`, root `README.md`, `CONTRIBUTING.md`, `.env.example`, `bootstrap-fork.sh` (validated `--name`, rotates `JWT_SECRET`, generates the database password and the broker login, prefixes the Compose names, sets `APP_NAME`), `FORKED-FROM.md`.

## Re-running this audit

```bash
npm run typecheck && npm run lint && npm run format:check && npm test && npm run security:delta:check && npm run docs:openapi:generate
```

Then write the result to a new file `docs/internal/audits/saas-readiness/audit-YYYY-MM-DD.md` (do not overwrite a prior audit) and update this checklist to point at it. See the kit [`README.md`](docs/internal/audits/saas-readiness/README.md) for the full re-audit recipe. Include a fork dry-run on a machine, or a database, that has never run the upstream stack: that is what C1 needs. Publish any throwaway services below port 49152, and keep a multi-day run's evidence under `.git/`, not `/tmp`. When Y6, Y7 and X62 are fixed, a fresh dated run can restate the verdict as **GOLD** per ADR-008.
