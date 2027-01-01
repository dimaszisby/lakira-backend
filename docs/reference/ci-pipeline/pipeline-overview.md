# Lakira Backend – CI/CD Overview (GitHub Actions)

## 1. Purpose

This document provides an overview of the **Continuous Integration / Continuous Delivery (CI/CD)** pipeline for the Lakira Backend using **GitHub Actions**.

It describes:

- Which stages run on each push / pull request.
- How tests and contract checks are wired into the pipeline.
- How staging deployments and contract tests fit together.

For high-level project-wide strategy, see `docs/reference/ci-pipeline/strategy.md`.

Open work on the pipeline is in the issue tracker, like all other open work: `docs/reference/issue-tracker.md`.

---

## 2. Goals

- Ensure every backend change is:
  - Linted and type-checked,
  - Covered by unit and integration tests,
  - Validated via API contract tests (Schemathesis),
    before being considered stable.

- Provide a **repeatable pipeline definition** suitable for:
  - Recruiters and interviewers reviewing the repository.
  - AI agents (Codex) helping maintain or extend the pipeline.

- Keep the implementation **cost-aware and simple**, using:
  - GitHub Actions as the CI engine.
  - Managed PaaS for staging deployments (Render) today; ADR-0042 (Accepted, not yet implemented)
    moves staging and production to a VPS running Docker Compose.

> Special Note for Codex: When modifying or generating workflow YAMLs for the backend, read this file and
> `docs/reference/ci-pipeline/workflow-guidelines.md` first. The workflow file itself (`.github/workflows/backend-ci.yml`) is the source of truth.

---

## 3. Backend CI/CD Pipeline Shape

### 3.1 Triggers

The main backend workflow is triggered on:

- `push` to:
  - `main`
  - `dev`
  - `staging`
- `pull_request` targeting (a working branch runs here, not on its push; ADR-0094):
  - `main`
  - `dev`
- manual trigger via `workflow_dispatch`

Not a pull request into `staging` (ADR-0113). The promotion pull request, `dev` into `staging`,
takes its required checks from the `dev` push run on the same commit, so a `dev` commit is tested
once. Fork Smoke and PRD Drift trigger the same way. A pull request into `staging` from
any other branch gets no run, and cannot merge until one is started by hand on its branch.

Runs are grouped per ref. A newer push cancels the running one everywhere except `staging` and
`main`, where it queues behind it, so a migration or a deploy is never cut off half-way (audit
2026-11-14 Y65). Only one run waits per branch: a newer push replaces the waiting one, whose commit
the newer one contains. On `main`, a run waiting for the `production` approval holds the queue, so
the next push to `main` runs nothing until that run is approved or rejected.

A release into `main` follows [release to `main`](../../how-to/ci-cd/release-to-main.md).

### 3.2 Stages (Jobs)

The workflow (`name: Lakira Backend CI`) has these jobs:

1. **checks** (`Lint & Typecheck`) – Lint, format check, typecheck, build and the OpenAPI
   consistency check
2. **security_delta** – Security framework tests, dependency delta check and gate evaluation. Runs in
   parallel with `checks`; a tripped gate fails the pipeline
3. **unit** (`Unit Tests`, needs `security_delta`) – `test:unit:coverage`, no service containers;
   uploads `backend-coverage-unit`
4. **integration** (`Integration Tests`, needs `security_delta`) – migrations, then
   `test:integration:coverage` with Postgres, Redis and RabbitMQ services; uploads
   `backend-coverage-integration`. `ENABLE_REDIS_INTEGRATION=true` connects the suite to the
   Redis service, so the `describeRedis` suites run rather than skip (#276). `test:e2e` follows, on
   the same database: one sign-up, sign-in and sign-out (#549)
5. **tests** (`Unit & Integration Tests`, needs `unit` and `integration`) – the check the rulesets
   require. It runs `if: always()` and fails unless both suites passed: without `if: always()` a
   failed suite would leave it skipped, which GitHub counts as passed (ADR-0081)
6. **contract_local** (needs `security_delta`) – Schemathesis against a locally started backend,
   on the `gate` profile: the spec's examples, then its coverage and fuzzing phases, with a fixed
   seed (#370). A route that refuses every request fails it too (#248). It starts its own server,
   so it does not wait for the tests
7. **image_smoke** (`Build and smoke the production image`) – Runs `scripts/image-smoke.sh`, which
   builds the production `Dockerfile` and checks the image by running it: non-root user, runtime
   dependencies only and no package manager (ADR-0147), `NODE_ENV` defaulting to `production`,
   `/health` and `/ready` served in production mode against its own TLS Postgres and Redis, and a
   clean stop on SIGTERM (ADR-0055).
   It then starts the worker, `node --import ./dist/instrument.js dist/worker.js`, from the same image against its own RabbitMQ,
   waits until every work queue has a consumer, and stops it cleanly (#319 Y63). It is the only
   place CI builds the image; the image is not pushed or deployed. It waits for no other job
8. **deploy_staging** (needs `checks`, `tests`, `contract_local` and `image_smoke`) – Deploy backend
   to Render staging (`staging` branch only)
9. **smoke_staging** (needs `deploy_staging`) – Smoke suite against live staging, with a login
   round trip as the staging smoke account (`staging` branch only; ADR-0095)
10. **deploy_production** (needs the same four) – Deploy to production (`main` branch only, behind
    the `production` environment's approval gate; no production service is provisioned yet). Off until the repository
    variable `PRODUCTION_DEPLOY_ENABLED` is `true`. It first checks that `main` holds the files of staging's newest
    commit (`scripts/staging-commit.sh`), and that staging runs that commit and is healthy (ADR-0161)
11. **smoke_production** (needs `deploy_production`) – The smoke suite against production, with a
    login round trip as production's own smoke account (`main` branch only; #319). It needs the
    `PRODUCTION_BASE_URL`, `PRODUCTION_SMOKE_EMAIL` and `PRODUCTION_SMOKE_PASSWORD` secrets

**Neither deploy job deploys the job worker.** Nothing hosts one yet, so the queue stays off in every deployed environment:
[`environments.md` § 7](../environments.md#7-the-job-worker).

Both deploy jobs post their hook with `curl --fail`, so a hook that answers an error fails the job,
and append `&ref=${GITHUB_SHA}`, so Render deploys the run's own commit rather than the branch's
head. The three `smoke_production` secrets are repository secrets: the job has no `environment:`.

A deploy waited for the tests and the contract run alone until #392 (Q61). The rulesets kept a commit
that failed `checks` from being promoted, but its deploy did not, and nothing held back an image that
failed its smoke: that was a workflow of its own, `image-smoke.yml`, which no deploy can wait for.
The promotion pull request opens when this workflow passes on `dev`, so it now waits for the image
smoke too.

`checks`, `security_delta`, then `unit`, `integration` and `contract_local` together: about four
minutes on a pull request, from 12m25s before the split (run 39613579195; ADR-0081). Each suite runs
once, with coverage; the plain runs that repeated them are gone.

Later, you may add:

- **e2e_backend** – A job of its own, once `test:e2e` has more than the sign-in flow.
- **performance** – Load tests against staging.

---

## 4. Key Workflows & Files

- **Workflow YAML (example):**
  - `.github/workflows/backend-ci.yml`
  - `.github/workflows/fork-smoke.yml` — `Fork Smoke`, same triggers as `backend-ci.yml`. Bootstraps
    the checkout as a fork (`bootstrap-fork.sh --name my-app`), starts `db redis rabbitmq` from the
    fork's own Compose file, then runs the image smoke, lint, `format:check`, typecheck,
    `docs:openapi:check`, `migrate:development`, `db:migrate:test` and `npm test`.
    It uses Compose rather than service containers on purpose: the credentials must flow from
    bootstrap through `.env` to `.env.test` (ADR-0051). A second job, `Fork without the example domain`,
    bootstraps the same fork, runs `node scripts/remove-example-domain.mjs`, and then lint, `format:check`,
    typecheck, `docs:openapi:check`, the build, `db:migrate:test`, both test suites with their coverage limits
    and the contract check on what is left (ADR-0156). Neither job is a required check.
  - `.github/workflows/release.yml` — `Release`, on a push to `main`. Tags a release that has a new version number and makes its
    release page (ADR-0162). It is the only job that may write to the repository, so it installs no package, reads no secret
    and runs one script, `scripts/github/release.ts`. How to release:
    [`release-to-main.md`](../../how-to/ci-cd/release-to-main.md).
  - `.github/workflows/staging-check.yml` — `Staging Check`, once a day at 20:17 UTC and by hand. Runs the smoke suite
    against live staging and expects the `staging` branch's newest commit. A second job, which has no staging secret,
    opens an issue while staging fails and closes it when it passes (ADR-0135), and another when the check could not test
    staging (#551). What each means and how to recover: [`environments.md` § 5.2](../environments.md#52-when-staging-stops-working).

- **Supporting scripts (recommended):**
  - `tests/contract/schemathesis/scripts/run-local.js`
  - `scripts/run-contract-local-full.mjs`

- **Backend configuration for CI:**
  - `package.json` scripts:
    - `lint`
    - `typecheck`
    - `test:unit`
    - `test:integration`
    - `test:contract:schemathesis:local:gate`
    - `seed:contract-tests`
    - `format:check`
    - `docs:openapi:check`
    - `build`
    - `start:test`

> Special Note for Codex: When normalizing `package.json` scripts, ensure they align with these names and that the workflow jobs call the same commands.

---

## 5. Environments & Secrets

The backend pipeline uses three logical environments:

1. **Local (developer)**
   - Runs via `npm run` commands directly.
   - Uses local Docker services for Postgres/Redis.
   - Runtime version: **Node.js 24.x (LTS)** — use `.nvmrc`, which CI reads through `node-version-file`.

2. **GitHub Actions (CI)**
   - Uses service containers for Postgres/Redis.
   - Uses secrets for DB credentials and JWT keys as needed.

3. **Staging (PaaS)**
   - Backend deployed on Render (managed platform).
   - Configured via platform environment variables.
   - The smoke suite points at this environment via `SMOKE_BASE_URL`.
   - Current staging API base URL: `https://lakira-backend-staging.onrender.com/api/v1`.

Detailed mapping (URLs, env vars, secrets) is maintained in:

- `docs/reference/environments.md`

### 5.1 Database Migrations in CI

- `npm run db:migrate:test` currently runs test migrations (`sequelize-cli db:migrate`) after ensuring build artifacts exist.
- Seeding for deterministic contract fixtures is handled separately by `npm run seed:contract-tests`, an explicit step in `contract_local` — Schemathesis reads its token, its seeded IDs and the people it signs in as from `tmp/contract-seed.json`.
- `npm run start:test` should assume those migrations have already run.
- Staging and production are migrated only by `migrate:staging:ci` and `migrate:production:ci`, in
  their deploy jobs (ADR-0090). There are no hand-run scripts for them (#319).
- A migration there waits at most 10 s for a lock, then fails the job with `canceling statement due to lock timeout`, before the
  release goes out (`src/config/config.cjs`, #447 H71). Re-run the job: finished migrations are skipped.
  The limit is sent as the connection opens, which a pooler such as PgBouncer can refuse: give CI the database's direct URL.
- A job that times out between the migration and the deploy hook leaves the new schema under the old release. That is accepted: it
  is a gap of seconds, a re-run closes it, and the old release runs on the new schema in every deploy, until the new one is up.
- If migrations require extra flags (e.g. skipping data seeds), document them in `package.json` scripts before updating workflows.

> Special Note for Codex: Do not modify migration commands inside workflows without updating this subsection and the corresponding scripts.

### 5.2 FE-Consumable Backend Contract (Current)

FE convention: `API_URL` and `NEXT_PUBLIC_API_BASE_URL` must resolve to the same backend base URL per environment.

| FE target         | Backend API base URL to use                          | Status                                     |
| ----------------- | ---------------------------------------------------- | ------------------------------------------ |
| Local             | `http://localhost:5000/api/v1`                       | Active (`npm run dev`)                     |
| Preview / Staging | `https://lakira-backend-staging.onrender.com/api/v1` | Active                                     |
| Production        | `TBD`                                                | Production backend URL not provisioned yet |

See `docs/reference/environments.md` for the full secret/env mapping.

---

## 6. Relationship to Testing & Contract Docs

The backend CI pipeline is tightly coupled with:

- `docs/explanation/testing-strategy.md`
- `docs/reference/ci-pipeline/workflow-guidelines.md`
- `docs/reference/commands.md`

CI jobs call the same scripts and commands referenced in those documents, ensuring that:

- The **theoretical testing strategy** is reflected in the **actual pipeline**.
- There is a single source of truth for each layer:
  - Testing strategy → `docs/explanation/testing-strategy.md`
  - CI/CD strategy → `docs/reference/ci-pipeline/`

---

## 7. Merge Requirements & Branch Protection

- The `contract_local` job is part of the default pipeline and must stay **green** before PR merges to `main`/`dev`/`staging`. It runs the `gate` profile; `npm run contract:local:gate` reproduces it locally, seed included.
- Enforce this via GitHub branch protection rules:
  1. Open **Repository Settings → Branches → Branch protection rules**.
  2. Require status checks to pass before merging and add `contract_local` (job name) to the required checks list.
  3. Optionally add `checks` + `security_delta` + `tests` so lint/security/unit/integration stay enforced. `smoke_staging` runs after the deploy, so it cannot gate a merge. See `docs/reference/branch-protection.md` for what is actually configured.
- Document exceptions in PR descriptions and re-run the workflow rather than bypassing checks, since contract seeds + Schemathesis rely on deterministic fixtures to catch regressions early.
- When new jobs are added (e.g., a nightly Schemathesis run), update this section and the branch protection configuration accordingly.

> Special Note for Codex: If you modify job names or add/remove required checks, update this section, § 3.2 and `docs/reference/branch-protection.md` so future contributors know which jobs gate merges.

---

## 8. Future Extensions

Planned/optional enhancements:

- **Staging hardening**:
  - Run Schemathesis against staging (`npm run test:contract:schemathesis:staging` exists; no CI job runs it).
  - Add stronger release gates for `staging` promotion flow.

- **Production rollout**:
  - Define production backend URL/domain (currently `TBD`).
  - `deploy_production` exists; the production target itself is pending ADR-0042's VPS.

---

## 9. Summary

- The Lakira Backend CI/CD is implemented with **GitHub Actions**, following the strategy in [`strategy.md`](./strategy.md).
- Pipelines are designed to:
  - Run on every push/PR,
  - Enforce lint, typecheck, unit, integration, and contract tests,
  - Deploy to and validate against staging on the `staging` branch.
- The documentation in this `ci-pipeline/` folder ensures that anyone (including AI agents) can understand and safely modify the pipeline without guesswork.
