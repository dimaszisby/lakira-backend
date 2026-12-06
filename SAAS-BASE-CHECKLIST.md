# SaaS Base Checklist

**Audit date:** 2026-12-04 (four independent graders on Opus at high effort from a session that wrote none of the window, fork dry-run, live reproductions and full re-grade, on Node 24)
**Full audit:** [`docs/internal/audits/saas-readiness/audit-2026-12-04.md`](docs/internal/audits/saas-readiness/audit-2026-12-04.md)
**Closeout summary:** [`docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md`](docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md)
**Kit overview:** [`docs/internal/audits/saas-readiness/README.md`](docs/internal/audits/saas-readiness/README.md)
**Verdict authority:** ADR-001 and ADR-008 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)

## Verdict

> **GOLD WITH CAVEATS — ADR-001 passes on every criterion. Clean GOLD is not restated: X62 stays
> open at P3, on the worker alone.** The API process no longer holds a connection while it waits on
> the mail provider: twenty invites at once on a pool of two, with a slow sender, all answered 201,
> and an unrelated read stayed under 80 ms. What holds is a per-user wait in the worker: a job
> sends while holding the user's rows, so a password change for that user waits up to one send.
> Z40 (names unique per organization) and Z22 (CI's contract job fuzzes) are confirmed closed.
> Every caveat C1 to C6 holds closed on its named routes. No P0, no P1, no cross-tenant exposure.
> Three new or raised P2 findings are open: Q1, Z1 and Q40.

## Fork-ready exit criteria

A repo is fork-ready only when **all four** hold (see ADR-001 in [`decisions.md`](docs/internal/audits/saas-readiness/decisions.md)):

| #   | Criterion                                                                                                                       | Status (2026-12-04)                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Zero P0 gaps remaining                                                                                                          | Yes                                                                                                                                                                                         |
| 2   | All six empirical commands green (`typecheck`, `lint`, `format:check`, `test`, `security:delta:check`, `docs:openapi:generate`) | Yes, on Node 24 on the macOS host and in a CI-like container, and in CI; the container's first `npm test` lost two Jest workers to its memory limit (#372), judged by the owner (audit § 2) |
| 3   | Categories 1 (Auth), 4 (Security), 6 (DX), 7 (Testing), 8 (CI/CD), 11 (Forkability) at ≥80% (pass)                              | Yes: 83%, 81%, 100%, 100%, 92%, 92%                                                                                                                                                         |
| 4   | `LICENSE` and `.env.example` present at repo root                                                                               | Yes                                                                                                                                                                                         |

**All four hold.** Clean GOLD waits on X62's worker half alone.

## Scorecard (re-graded 2026-12-04)

Partial counts half toward a category's score.

| Category                                | Pass   | Partial | Fail  | N/A   |
| --------------------------------------- | ------ | ------- | ----- | ----- |
| 1. Authentication & Authorization       | 5      | 0       | 1     | 0     |
| 2. API Design & Contracts               | 6      | 0       | 0     | 0     |
| 3. Database Layer                       | 3      | 2       | 0     | 0     |
| 4. Security                             | 5      | 3       | 0     | 0     |
| 5. Error Handling & Observability       | 4      | 1       | 1     | 0     |
| 6. Developer Experience & Onboarding    | 6      | 0       | 0     | 0     |
| 7. Testing                              | 6      | 0       | 0     | 0     |
| 8. CI/CD & Deployment                   | 5      | 1       | 0     | 0     |
| 9. Multi-Tenancy & SaaS-Specific        | 2      | 1       | 2     | 0     |
| 10. Code Architecture & Maintainability | 2      | 3       | 0     | 0     |
| 11. Forkability                         | 5      | 1       | 0     | 0     |
| **Total (65 items)**                    | **49** | **12**  | **4** | **0** |

**Severity counts (open):** P0 = **0**. P1 = **0**. P2: Q1, Z1 and Q40 (new or raised), Y64 and
Y65, plus X7 and #238 kept on purpose and N7. X62 is open at P3 and gates GOLD. The four Fails are
by-design deferrals: OAuth, APM, subscription/plan model, outbound webhooks.

## Empirical commands (2026-12-04, Node 24)

| Command                         | Result                                                                                                                                                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`             | exit 0                                                                                                                                                                                                                       |
| `npm run lint`                  | exit 0                                                                                                                                                                                                                       |
| `npm run format:check`          | exit 0                                                                                                                                                                                                                       |
| `npm test`                      | exit 0 on the host (unit 2028; integration 429) and on runs 2 and 3 in a Linux container like CI's job (unit 2027, 1 skipped; integration 429). The container's run 1 exit 1: two Jest workers killed for memory (audit § 2) |
| `npm run security:delta:check`  | exit 0 (5 medium dependency findings; 0 high/critical)                                                                                                                                                                       |
| `npm run docs:openapi:generate` | exit 0 (regenerated spec identical to committed)                                                                                                                                                                             |

Also green: `build`, `docs:openapi:check`, `security:delta:gate`, unit and integration coverage
(thresholds enforced), `docker:smoke`, `contract:local:gate` as CI runs it (1546 cases, the `gate`
profile), and CI on `3e71521`. With Redis integration on, the contract gate trips the per-user
wrong-password counter's 429 (Q25, P3).

## Top gaps — path to GOLD

1. **X62 · Queue (P3, gates GOLD)** — a worker job sends its email while holding the user's rows;
   a password change for that user waited 8.9 s behind a 9 s send. Reproduced. #310.
2. **Q1 · Auth (P2)** — the login lockout checks before bcrypt and counts after it, so thirty
   parallel wrong guesses all got through. Reproduced.
3. **Z1 · Auth (P2)** — a login with the old password during a password change keeps its session.
   Reproduced in 20 of 20 trials.
4. **Q40 · Validation (P2)** — a category name over 255 characters answers 500. Reproduced.
5. **Y64, Y65 · Deployment (P2)** — the production gate cannot be passed by a pull-request merge
   (#316, waits on the owner); a cancelled push can cut a deploy short and a failed hook passes.

Closed and confirmed in the run of 2026-12-04: Z40, Z22 and X62's API-process half (Y22's rest
narrowed to P3), and again C1 to C6, S1, S2 and X60. Full evidence (file:line) is in the
[dated audit](docs/internal/audits/saas-readiness/audit-2026-12-04.md).

## What's already strong (Pass-graded highlights)

- **Multi-tenancy:** `Organization` + `Membership`, `organizationId` on every domain table, repository-layer row isolation, tenant-scoped cache keys (ADR-0035), cross-org checks on every organization, invite and membership route. No cross-tenant read or write found on 2026-12-04; metric and category names are unique per organization (Z40 closed).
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
