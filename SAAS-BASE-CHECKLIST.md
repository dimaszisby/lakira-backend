# SaaS Base Checklist

**Audit date:** 2026-12-28 (five independent graders on Opus, the two security ones at xhigh effort, from a session that wrote none of the window, fork dry-run, live reproductions and full re-grade, on Node 24)
**Full audit:** [`docs/internal/audits/saas-readiness/audit-2026-12-28.md`](docs/internal/audits/saas-readiness/audit-2026-12-28.md)
**Closeout summary:** [`docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`](docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
**Kit overview:** [`docs/internal/audits/saas-readiness/README.md`](docs/internal/audits/saas-readiness/README.md)
**Verdict authority:** ADR-001 and ADR-008 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)
**In a fork:** the `docs/internal/` files this page names are not here. They are in the upstream repository, at the commit `FORKED-FROM.md` records.

## Verdict

> **GOLD.** All four ADR-001 criteria hold, every condition set for GOLD is confirmed closed (C1 to
> C6, S1, S2, X62), and no P0 or P1 is open. The fixes the last run was owed are confirmed. Open P2
> findings, named and not hidden: Y64 (the production gate), L20 (some time zone names answer 500) and L45
> (removing the example domain leaves a fork's unit suite red). One margin is thin: category 1 can score 83% at
> most without OAuth.

## Fork-ready exit criteria

A repo is fork-ready only when **all four** hold (see ADR-001 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)):

| #   | Criterion                                                                                                                       | Status (2026-12-28)                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | Zero P0 gaps remaining                                                                                                          | Yes                                                                                                                           |
| 2   | All six empirical commands green (`typecheck`, `lint`, `format:check`, `test`, `security:delta:check`, `docs:openapi:generate`) | Yes, on Node 24 on the macOS host, in a Linux container (`npm test` on its second run there: the first lacked `jq`) and in CI |
| 3   | Categories 1 (Auth), 4 (Security), 6 (DX), 7 (Testing), 8 (CI/CD), 11 (Forkability) at ≥80% (pass)                              | Yes: 83%, 100%, 100%, 100%, 92%, 92%                                                                                          |
| 4   | `LICENSE` and `.env.example` present at repo root                                                                               | Yes                                                                                                                           |

**All four hold**, and the verdict is GOLD.

## Scorecard (re-graded 2026-12-28)

Partial counts half toward a category's score. One item moved: metrics and APM readiness rose to Pass on code
added since the last run. Genericness stays Partial, on L45 where it was on G24.

| Category                                | Pass   | Partial | Missing | N/A   |
| --------------------------------------- | ------ | ------- | ------- | ----- |
| 1. Authentication & Authorization       | 5      | 0       | 1       | 0     |
| 2. API Design & Contracts               | 6      | 0       | 0       | 0     |
| 3. Database Layer                       | 5      | 0       | 0       | 0     |
| 4. Security                             | 8      | 0       | 0       | 0     |
| 5. Error Handling & Observability       | 6      | 0       | 0       | 0     |
| 6. Developer Experience & Onboarding    | 6      | 0       | 0       | 0     |
| 7. Testing                              | 6      | 0       | 0       | 0     |
| 8. CI/CD & Deployment                   | 5      | 1       | 0       | 0     |
| 9. Multi-Tenancy & SaaS-Specific        | 2      | 0       | 3       | 0     |
| 10. Code Architecture & Maintainability | 5      | 0       | 0       | 0     |
| 11. Forkability                         | 5      | 1       | 0       | 0     |
| **Total (65 items)**                    | **59** | **2**   | **4**   | **0** |

**Severity counts (open, graded):** P0 = **0**. P1 = **0**. P2 = 3: Y64, L20 and L45. #238 and #266 are graded P3
by this run, and P2 in the tracker. #236 and #237, deployment settings, are P2 in the tracker and not graded. The four Missing are
optional capabilities the base leaves out: OAuth, a subscription/plan model, feature flags, outbound webhooks.

## Empirical commands (2026-12-28, Node 24)

| Command                         | Result                                                                                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`             | exit 0                                                                                                                                                     |
| `npm run lint`                  | exit 0                                                                                                                                                     |
| `npm run format:check`          | exit 0                                                                                                                                                     |
| `npm test`                      | exit 0 on the first run on the host (unit 3376; integration 975), and in a Linux container once `jq` was installed (unit 3375, 1 skipped; integration 975) |
| `npm run security:delta:check`  | exit 0                                                                                                                                                     |
| `npm run docs:openapi:generate` | exit 0 (regenerated spec identical to committed)                                                                                                           |

Also green: `build`, `docs:openapi:check`, `security:delta:gate`, unit and integration coverage
(thresholds enforced), `docker:smoke`, and CI on `ecc1c73b`. `contract:local:gate` as CI runs it passed on its first
run (1734 cases, the `gate` profile) and in 3 of 5: its test tool can fail at random, with every answer of the API
right (L31, P3). GitHub has not shown it in 121 runs.

## Top gaps

1. **L20 · API (P2)** — a time zone that validation accepts can answer 500 on the analytics routes, because the
   database image lacks the older names, such as `Asia/Calcutta` (#549).
2. **L45 · Forkability (P2)** — a fork that removes the example domain as the tutorial says ends with 11 failing
   unit tests (#550). Fixed since by one command that removes it (#562, ADR-0156); the next audit confirms it.
3. **Y64 · Deployment (P2)** — the production gate cannot be passed by a pull-request merge
   (#316, waits on the owner).

Closed and confirmed in the run of 2026-12-28: G24 (#460), the part of N6 that delayed emails (#242), G2 (#464), and
twelve findings of the security audit of 2026-12-26; and again C1 to C6, S1, S2, X62, X60, Q1, Z1, J1, J2, K3, J60 to J64
and #430. Full evidence (file:line) is in the [dated audit](docs/internal/audits/saas-readiness/audit-2026-12-28.md).

## What's already strong (Pass-graded highlights)

- **Multi-tenancy:** `Organization` + `Membership`, `organizationId` on every domain table, repository-layer row isolation, tenant-scoped cache keys (ADR-0035), cross-org checks on every organization, invite and membership route. No cross-tenant read or write found on 2026-12-28; metric and category names are unique per organization (Z40 closed).
- **Auth:** refresh-token family with single-use rotation + reuse-revocation, the cookie scoped to the auth routes; org-scoped RBAC via membership roles; Redis-backed login lockout that parallel guesses cannot outrun (Q1 closed), counted in memory while Redis is down; `TokenProvider.verify()` port. A password reset or change ends every other session, and credentials change only behind the current password (Y6, Y7 closed).
- **Production safety:** startup refuses production-unsafe switches in production and staging (ADR-0036, 0048, 0049, 0088, 0089), the database certificate is verified, and the image defaults `NODE_ENV=production` (ADR-0050).
- **Observability:** request-ID propagation via AsyncLocalStorage, across the queue too; logs to stdout with key-based redaction; Sentry in the API and the worker with every hook guarded and span attributes by allowlist (ADR-0091); `/api/v1/ready` DB+Redis readiness probe.
- **Contracts:** one documented error envelope for every error path, rate limits included (ADR-0057), OpenAPI generated from Zod and gated on both drift and validity, Schemathesis fuzzing of 53 operations in CI's required contract job, its exceptions named per operation (#364, Z22 closed).
- **Queue:** a consumer cancelled on SIGTERM stops intake and drains; a job holds one connection and frees it, with its slot, before it sends (X62 closed); the worker runs no more jobs than its pool, a channel the broker closes is reopened, and the API sends an email only after its transaction commits (ADR-0100, ADR-0102, ADR-0105).
- **Forkability scaffolding:** `LICENSE`, root `README.md`, `CONTRIBUTING.md`, `.env.example`, `bootstrap-fork.sh` (validated `--name`, rotates `JWT_SECRET`, generates the database password and the broker login, prefixes the Compose names, sets `APP_NAME`), `FORKED-FROM.md`.

## Re-running this audit

```bash
npm run typecheck && npm run lint && npm run format:check && npm test && npm run security:delta:check && npm run docs:openapi:generate
```

Then write the result to a new file `docs/internal/audits/saas-readiness/audit-YYYY-MM-DD.md` (do not overwrite a prior audit) and update this checklist to point at it. See the kit [`README.md`](docs/internal/audits/saas-readiness/README.md) for the full re-audit recipe. Include a fork dry-run on a machine, or a database, that has never run the upstream stack: that is what C1 needs. Publish any throwaway services below port 49152, and keep a multi-day run's evidence under `.git/`, not `/tmp`. The verdict is a record of the commit it names; a fresh dated run restates or lowers it, per ADR-002 and ADR-008.
