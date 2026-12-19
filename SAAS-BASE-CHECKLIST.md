# SaaS Base Checklist

**Audit date:** 2026-12-16 (four independent graders on Opus at high effort, and a fifth for four owed ids, from a session that wrote none of the window, fork dry-run, live reproductions and full re-grade, on Node 24)
**Full audit:** [`docs/internal/audits/saas-readiness/audit-2026-12-16.md`](docs/internal/audits/saas-readiness/audit-2026-12-16.md)
**Closeout summary:** [`docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`](docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
**Kit overview:** [`docs/internal/audits/saas-readiness/README.md`](docs/internal/audits/saas-readiness/README.md)
**Verdict authority:** ADR-001 and ADR-008 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)

## Verdict

> **GOLD WITH CAVEATS — ADR-001 passes on every criterion. Clean GOLD is not restated: X62 stays
> open at P3, on the worker's job slots alone.** No job or request holds a connection or the
> user's rows while it waits on the mail provider: a password change behind a 9 s send answered in
> 336 ms at most, where it took 8.9 s. What holds is throughput: a job keeps its worker slot
> through its send, so slow sends hold back jobs that send nothing. Q1 (the login lockout) and Z1
> (sessions across a password change) are confirmed closed. Every caveat C1 to C6 holds closed on
> its named routes. No P0, no P1, no cross-tenant exposure. Two new P2 findings are open: K3 and
> K61.

## Fork-ready exit criteria

A repo is fork-ready only when **all four** hold (see ADR-001 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)):

| #   | Criterion                                                                                                                       | Status (2026-12-16)                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1   | Zero P0 gaps remaining                                                                                                          | Yes                                                                                                  |
| 2   | All six empirical commands green (`typecheck`, `lint`, `format:check`, `test`, `security:delta:check`, `docs:openapi:generate`) | Yes, each on its first run, on Node 24 on the macOS host and in a CI-like Linux container, and in CI |
| 3   | Categories 1 (Auth), 4 (Security), 6 (DX), 7 (Testing), 8 (CI/CD), 11 (Forkability) at ≥80% (pass)                              | Yes: 83%, 94%, 100%, 100%, 92%, 92%                                                                  |
| 4   | `LICENSE` and `.env.example` present at repo root                                                                               | Yes                                                                                                  |

**All four hold.** Clean GOLD waits on X62's worker slots alone.

## Scorecard (re-graded 2026-12-16)

Partial counts half toward a category's score.

| Category                                | Pass   | Partial | Fail  | N/A   |
| --------------------------------------- | ------ | ------- | ----- | ----- |
| 1. Authentication & Authorization       | 5      | 0       | 1     | 0     |
| 2. API Design & Contracts               | 6      | 0       | 0     | 0     |
| 3. Database Layer                       | 3      | 2       | 0     | 0     |
| 4. Security                             | 7      | 1       | 0     | 0     |
| 5. Error Handling & Observability       | 4      | 1       | 1     | 0     |
| 6. Developer Experience & Onboarding    | 6      | 0       | 0     | 0     |
| 7. Testing                              | 6      | 0       | 0     | 0     |
| 8. CI/CD & Deployment                   | 5      | 1       | 0     | 0     |
| 9. Multi-Tenancy & SaaS-Specific        | 2      | 1       | 2     | 0     |
| 10. Code Architecture & Maintainability | 2      | 3       | 0     | 0     |
| 11. Forkability                         | 5      | 1       | 0     | 0     |
| **Total (65 items)**                    | **51** | **10**  | **4** | **0** |

**Severity counts (open):** P0 = **0**. P1 = **0**. P2: K3 and K61 (new), Y64, plus X7 and #238
kept on purpose and N7. X62 is open at P3 and gates GOLD. The four Fails are by-design deferrals:
OAuth, APM, subscription/plan model, outbound webhooks.

## Empirical commands (2026-12-16, Node 24)

| Command                         | Result                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run typecheck`             | exit 0                                                                                                                                           |
| `npm run lint`                  | exit 0                                                                                                                                           |
| `npm run format:check`          | exit 0                                                                                                                                           |
| `npm test`                      | exit 0 on the first run, on the host (unit 2303; integration 573) and in a Linux container like CI's job (unit 2302, 1 skipped; integration 573) |
| `npm run security:delta:check`  | exit 0 (6 medium dependency findings; 0 high/critical)                                                                                           |
| `npm run docs:openapi:generate` | exit 0 (regenerated spec identical to committed)                                                                                                 |

Also green: `build`, `docs:openapi:check`, `security:delta:gate`, unit and integration coverage
(thresholds enforced), `docker:smoke`, `contract:local:gate` as CI runs it (1565 cases, the `gate`
profile), and CI on `26c175d`. With Redis integration on, the contract gate trips the per-user
wrong-password counter's 429 (Q25, P3).

## Top gaps — path to GOLD

1. **X62 · Queue (P3, gates GOLD)** — a worker job keeps its slot through its send; with two 9 s
   sends, a job that sends nothing waited 9.1 s. Reproduced (K60). #310.
2. **K3 · Auth (P2)** — `/auth/switch-org` turns any current access token into a new 30-day
   refresh session and ends the victim's. Reproduced.
3. **K61 · Rate limiting (P2)** — a Redis outage makes every limited route answer 500, and with
   Redis down from boot stops the API, whatever `REDIS_REQUIRED` says. Reproduced. With #417.
4. **Y64 · Deployment (P2)** — the production gate cannot be passed by a pull-request merge
   (#316, waits on the owner).

Closed and confirmed in the run of 2026-12-16: Q1, Z1 and S1, and again C1 to C6, S2 and X60. Q40
is narrowed to P3 (its 500 is gone). Full evidence (file:line) is in the
[dated audit](docs/internal/audits/saas-readiness/audit-2026-12-16.md).

## What's already strong (Pass-graded highlights)

- **Multi-tenancy:** `Organization` + `Membership`, `organizationId` on every domain table, repository-layer row isolation, tenant-scoped cache keys (ADR-0035), cross-org checks on every organization, invite and membership route. No cross-tenant read or write found on 2026-12-16; metric and category names are unique per organization (Z40 closed).
- **Auth:** refresh-token family with single-use rotation + reuse-revocation, the cookie scoped to the auth routes; org-scoped RBAC via membership roles; Redis-backed login lockout (raceable by parallel guesses, Q1); `TokenProvider.verify()` port. A password reset or change ends every other session, and credentials change only behind the current password (Y6, Y7 closed).
- **Production safety:** startup refuses production-unsafe switches in production and staging (ADR-0036, 0048, 0049, 0088, 0089), the database certificate is verified, and the image defaults `NODE_ENV=production` (ADR-0050).
- **Observability:** request-ID propagation via AsyncLocalStorage, across the queue too; logs to stdout with key-based redaction; Sentry in the API and the worker with every hook guarded and span attributes by allowlist (ADR-0091); `/api/v1/ready` DB+Redis readiness probe.
- **Contracts:** one documented error envelope for every error path, rate limits included (ADR-0057), OpenAPI generated from Zod and gated on both drift and validity, Schemathesis fuzzing of 45 operations in CI's required contract job, its exceptions named per operation (#364, Z22 closed).
- **Queue:** a consumer cancelled on SIGTERM stops intake and drains; a job holds one connection; the worker runs no more jobs than its pool, a channel the broker closes is reopened, and the API sends an email only after its transaction commits (ADR-0100, ADR-0102, ADR-0105).
- **Forkability scaffolding:** `LICENSE`, root `README.md`, `CONTRIBUTING.md`, `.env.example`, `bootstrap-fork.sh` (validated `--name`, rotates `JWT_SECRET`, generates the database password and the broker login, prefixes the Compose names, sets `APP_NAME`), `FORKED-FROM.md`.

## Re-running this audit

```bash
npm run typecheck && npm run lint && npm run format:check && npm test && npm run security:delta:check && npm run docs:openapi:generate
```

Then write the result to a new file `docs/internal/audits/saas-readiness/audit-YYYY-MM-DD.md` (do not overwrite a prior audit) and update this checklist to point at it. See the kit [`README.md`](docs/internal/audits/saas-readiness/README.md) for the full re-audit recipe. Include a fork dry-run on a machine, or a database, that has never run the upstream stack: that is what C1 needs. Publish any throwaway services below port 49152, and keep a multi-day run's evidence under `.git/`, not `/tmp`. When X62's worker half is fixed, a fresh dated run can restate the verdict as **GOLD** per ADR-008.
