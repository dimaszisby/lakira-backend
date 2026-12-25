# SaaS Base Checklist

**Audit date:** 2026-12-23 (four independent graders on Opus at high effort, from a session that wrote none of the window, fork dry-run, live reproductions and full re-grade, on Node 24)
**Full audit:** [`docs/internal/audits/saas-readiness/audit-2026-12-23.md`](docs/internal/audits/saas-readiness/audit-2026-12-23.md)
**Closeout summary:** [`docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`](docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
**Kit overview:** [`docs/internal/audits/saas-readiness/README.md`](docs/internal/audits/saas-readiness/README.md)
**Verdict authority:** ADR-001 and ADR-008 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)
**In a fork:** the `docs/internal/` files this page names are not here. They are in the upstream repository, at the commit `FORKED-FROM.md` records.

## Verdict

> **GOLD.** All four ADR-001 criteria hold, every condition set for GOLD is confirmed closed (C1 to
> C6, S1, S2, X62), and no P0 or P1 is open. J2 (P2, session handling), which held the last run at NOT
> FORK-READY, is confirmed closed. Open P2 findings, named and not hidden: G24 (removing the example
> domain breaks a fork's migrations), Y64 (the production gate), #238, N7, #242 and #266. Two margins are
> thin: category 1 can score 83% at most without OAuth, and category 11 passes under ADR-013's grades where
> the last run's grades would give 75% (audit § 7).

## Fork-ready exit criteria

A repo is fork-ready only when **all four** hold (see ADR-001 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)):

| #   | Criterion                                                                                                                       | Status (2026-12-23)                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1   | Zero P0 gaps remaining                                                                                                          | Yes                                                                                                  |
| 2   | All six empirical commands green (`typecheck`, `lint`, `format:check`, `test`, `security:delta:check`, `docs:openapi:generate`) | Yes, each on its first run, on Node 24 on the macOS host and in a CI-like Linux container, and in CI |
| 3   | Categories 1 (Auth), 4 (Security), 6 (DX), 7 (Testing), 8 (CI/CD), 11 (Forkability) at ≥80% (pass)                              | Yes: 83%, 100%, 100%, 100%, 92%, 92%                                                                 |
| 4   | `LICENSE` and `.env.example` present at repo root                                                                               | Yes                                                                                                  |

**All four hold**, and the verdict is GOLD.

## Scorecard (re-graded 2026-12-23)

Partial counts half toward a category's score. This is the first run on ADR-013's grades: ten items rose
to Pass and one fell to Missing with no code change, and the audit's § 7 lists them. One item rose on a
fix (J2), and one fell on a new finding (G24).

| Category                                | Pass   | Partial | Missing | N/A   |
| --------------------------------------- | ------ | ------- | ------- | ----- |
| 1. Authentication & Authorization       | 5      | 0       | 1       | 0     |
| 2. API Design & Contracts               | 6      | 0       | 0       | 0     |
| 3. Database Layer                       | 5      | 0       | 0       | 0     |
| 4. Security                             | 8      | 0       | 0       | 0     |
| 5. Error Handling & Observability       | 5      | 1       | 0       | 0     |
| 6. Developer Experience & Onboarding    | 6      | 0       | 0       | 0     |
| 7. Testing                              | 6      | 0       | 0       | 0     |
| 8. CI/CD & Deployment                   | 5      | 1       | 0       | 0     |
| 9. Multi-Tenancy & SaaS-Specific        | 2      | 0       | 3       | 0     |
| 10. Code Architecture & Maintainability | 5      | 0       | 0       | 0     |
| 11. Forkability                         | 5      | 1       | 0       | 0     |
| **Total (65 items)**                    | **58** | **3**   | **4**   | **0** |

**Severity counts (open, graded):** P0 = **0**. P1 = **0**. P2 = 6: G24, Y64, #238, N7, #242 and #266.
#236 and #237, deployment settings, are P2 in the tracker and not graded. The four Missing are optional
capabilities the base leaves out: OAuth, a subscription/plan model, feature flags, outbound webhooks.

## Empirical commands (2026-12-23, Node 24)

| Command                         | Result                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run typecheck`             | exit 0                                                                                                                                           |
| `npm run lint`                  | exit 0                                                                                                                                           |
| `npm run format:check`          | exit 0                                                                                                                                           |
| `npm test`                      | exit 0 on the first run, on the host (unit 2407; integration 609) and in a Linux container like CI's job (unit 2406, 1 skipped; integration 609) |
| `npm run security:delta:check`  | exit 0                                                                                                                                           |
| `npm run docs:openapi:generate` | exit 0 (regenerated spec identical to committed)                                                                                                 |

Also green: `build`, `docs:openapi:check`, `security:delta:gate`, unit and integration coverage
(thresholds enforced), `docker:smoke`, `contract:local:gate` as CI runs it (1566 cases, the `gate`
profile), and CI on `217c5c8`. With Redis integration on, the contract gate trips the per-user
wrong-password counter's 429 (Q25, P3).

## Top gaps

1. **G24 · Forkability (P2)** — the fork tutorial's list of migrations to remove leaves later ones that
   alter the removed tables, so an empty database stops at `20260208174550` (#460). A fix is merged (ADR-0128); no run has confirmed it.
2. **Y64 · Deployment (P2)** — the production gate cannot be passed by a pull-request merge
   (#316, waits on the owner).
3. **Kept or deferred P2s** — users behind one proxy share a limit (#238), no metrics or tracing beyond
   Sentry (#241), no fairness between organizations in the queue (#242), and a cache invalidation that
   walks the whole keyspace (#266).

Closed and confirmed in the run of 2026-12-23: J2, J1 and #376's items (Z60, Z61, Z62, and the rests of Y62
and #252), and again C1 to C6, S1, S2, X62, X60, Q1, Z1, K3, J60 to J64 and #430. Full evidence (file:line)
is in the [dated audit](docs/internal/audits/saas-readiness/audit-2026-12-23.md).

## What's already strong (Pass-graded highlights)

- **Multi-tenancy:** `Organization` + `Membership`, `organizationId` on every domain table, repository-layer row isolation, tenant-scoped cache keys (ADR-0035), cross-org checks on every organization, invite and membership route. No cross-tenant read or write found on 2026-12-23; metric and category names are unique per organization (Z40 closed).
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
