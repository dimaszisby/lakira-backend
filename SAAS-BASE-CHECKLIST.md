# SaaS Base Checklist

**Audit date:** 2026-12-22 (four independent graders on Opus at high effort, from a session that wrote none of the window, fork dry-run, live reproductions and full re-grade, on Node 24)
**Full audit:** [`docs/internal/audits/saas-readiness/audit-2026-12-22.md`](docs/internal/audits/saas-readiness/audit-2026-12-22.md)
**Closeout summary:** [`docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`](docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
**Kit overview:** [`docs/internal/audits/saas-readiness/README.md`](docs/internal/audits/saas-readiness/README.md)
**Verdict authority:** ADR-001 and ADR-008 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)

## Verdict

> **NOT FORK-READY — ADR-001 fails criterion 3: category 1 scores 75%, under 80%.** No code
> regressed. J2 (P2, session handling, open since the last run) now makes one category-1 item
> Partial under its grader's stated standard, and OAuth is missing. Everything else holds: every
> condition set for GOLD is closed (C1 to C6, S1, S2, X62); a Redis that hangs or refuses writes no
> longer stalls requests, holds the connection pool or answers 500 (J60 to J62); a hung Redis no longer
> holds a worker slot or a clean stop (J63, J64); and a Redis that is not required is retried for good
> (#430). No P0, no P1, no cross-tenant exposure. Fixing J2 is what stands between this commit and GOLD.

## Fork-ready exit criteria

A repo is fork-ready only when **all four** hold (see ADR-001 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)):

| #   | Criterion                                                                                                                       | Status (2026-12-22)                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1   | Zero P0 gaps remaining                                                                                                          | Yes                                                                                                  |
| 2   | All six empirical commands green (`typecheck`, `lint`, `format:check`, `test`, `security:delta:check`, `docs:openapi:generate`) | Yes, each on its first run, on Node 24 on the macOS host and in a CI-like Linux container, and in CI |
| 3   | Categories 1 (Auth), 4 (Security), 6 (DX), 7 (Testing), 8 (CI/CD), 11 (Forkability) at ≥80% (pass)                              | **No**: 75%, 100%, 100%, 100%, 92%, 83%                                                              |
| 4   | `LICENSE` and `.env.example` present at repo root                                                                               | Yes                                                                                                  |

**Criterion 3 fails**, and the verdict is NOT FORK-READY.

## Scorecard (re-graded 2026-12-22)

Partial counts half toward a category's score. No category moved on a code change: graders applied
different standards to the same open findings, which the checklist does not define.

| Category                                | Pass   | Partial | Missing | N/A   |
| --------------------------------------- | ------ | ------- | ------- | ----- |
| 1. Authentication & Authorization       | 4      | 1       | 1       | 0     |
| 2. API Design & Contracts               | 4      | 2       | 0       | 0     |
| 3. Database Layer                       | 3      | 2       | 0       | 0     |
| 4. Security                             | 8      | 0       | 0       | 0     |
| 5. Error Handling & Observability       | 4      | 2       | 0       | 0     |
| 6. Developer Experience & Onboarding    | 6      | 0       | 0       | 0     |
| 7. Testing                              | 6      | 0       | 0       | 0     |
| 8. CI/CD & Deployment                   | 5      | 1       | 0       | 0     |
| 9. Multi-Tenancy & SaaS-Specific        | 2      | 1       | 2       | 0     |
| 10. Code Architecture & Maintainability | 2      | 3       | 0       | 0     |
| 11. Forkability                         | 4      | 2       | 0       | 0     |
| **Total (65 items)**                    | **48** | **14**  | **3**   | **0** |

**Severity counts (open):** P0 = **0**. P1 = **0**. P2 = 4: J2 and Y64, plus #238 kept on purpose and
N7. The three Missing are by-design deferrals: OAuth, subscription/plan model, outbound webhooks.

## Empirical commands (2026-12-22, Node 24)

| Command                         | Result                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run typecheck`             | exit 0                                                                                                                                           |
| `npm run lint`                  | exit 0                                                                                                                                           |
| `npm run format:check`          | exit 0                                                                                                                                           |
| `npm test`                      | exit 0 on the first run, on the host (unit 2391; integration 595) and in a Linux container like CI's job (unit 2390, 1 skipped; integration 595) |
| `npm run security:delta:check`  | exit 0                                                                                                                                           |
| `npm run docs:openapi:generate` | exit 0 (regenerated spec identical to committed)                                                                                                 |

Also green: `build`, `docs:openapi:check`, `security:delta:gate`, unit and integration coverage
(thresholds enforced), `docker:smoke`, `contract:local:gate` as CI runs it (1566 cases, the `gate`
profile), and CI on `a97307b`. With Redis integration on, the contract gate trips the per-user
wrong-password counter's 429 (Q25, P3).

## Top gaps

1. **J2 · Sessions (P2)** — details withheld; drafted as a private advisory. Reproduced. It holds
   category 1 under 80%, and so the verdict.
2. **The scorecard's definitions (the owner's decision)** — the checklist names Pass, Partial and
   Missing without defining them, and graders read them differently.
3. **Y64 · Deployment (P2)** — the production gate cannot be passed by a pull-request merge
   (#316, waits on the owner).

Closed and confirmed in the run of 2026-12-22: J60 to J64, #430, #375's items and Q40's entity half,
and again C1 to C6, S1, S2, X62, X60, Q1, Z1 and K3. Full evidence (file:line) is in the
[dated audit](docs/internal/audits/saas-readiness/audit-2026-12-22.md).

## What's already strong (Pass-graded highlights)

- **Multi-tenancy:** `Organization` + `Membership`, `organizationId` on every domain table, repository-layer row isolation, tenant-scoped cache keys (ADR-0035), cross-org checks on every organization, invite and membership route. No cross-tenant read or write found on 2026-12-22; metric and category names are unique per organization (Z40 closed).
- **Auth:** refresh-token family with single-use rotation + reuse-revocation, the cookie scoped to the auth routes; org-scoped RBAC via membership roles; Redis-backed login lockout that parallel guesses cannot outrun (Q1 closed), counted in memory while Redis is down; `TokenProvider.verify()` port. A password reset or change ends every other session, and credentials change only behind the current password (Y6, Y7 closed).
- **Production safety:** startup refuses production-unsafe switches in production and staging (ADR-0036, 0048, 0049, 0088, 0089), the database certificate is verified, and the image defaults `NODE_ENV=production` (ADR-0050).
- **Observability:** request-ID propagation via AsyncLocalStorage, across the queue too; logs to stdout with key-based redaction; Sentry in the API and the worker with every hook guarded and span attributes by allowlist (ADR-0091); `/api/v1/ready` DB+Redis readiness probe.
- **Contracts:** one documented error envelope for every error path, rate limits included (ADR-0057), OpenAPI generated from Zod and gated on both drift and validity, Schemathesis fuzzing of 45 operations in CI's required contract job, its exceptions named per operation (#364, Z22 closed).
- **Queue:** a consumer cancelled on SIGTERM stops intake and drains; a job holds one connection and frees it, with its slot, before it sends (X62 closed); the worker runs no more jobs than its pool, a channel the broker closes is reopened, and the API sends an email only after its transaction commits (ADR-0100, ADR-0102, ADR-0105).
- **Forkability scaffolding:** `LICENSE`, root `README.md`, `CONTRIBUTING.md`, `.env.example`, `bootstrap-fork.sh` (validated `--name`, rotates `JWT_SECRET`, generates the database password and the broker login, prefixes the Compose names, sets `APP_NAME`), `FORKED-FROM.md`.

## Re-running this audit

```bash
npm run typecheck && npm run lint && npm run format:check && npm test && npm run security:delta:check && npm run docs:openapi:generate
```

Then write the result to a new file `docs/internal/audits/saas-readiness/audit-YYYY-MM-DD.md` (do not overwrite a prior audit) and update this checklist to point at it. See the kit [`README.md`](docs/internal/audits/saas-readiness/README.md) for the full re-audit recipe. Include a fork dry-run on a machine, or a database, that has never run the upstream stack: that is what C1 needs. Publish any throwaway services below port 49152, and keep a multi-day run's evidence under `.git/`, not `/tmp`. The verdict is a record of the commit it names; a fresh dated run restates or lowers it, per ADR-002 and ADR-008.
