# Lakira Backend – Environments Matrix

> **This document describes the Render-based topology, which is now superseded in principle.**
> [ADR-0042](../explanation/decisions/adr-0042-vps-compose-deployment-topology.md) was **Accepted on
> 2026-09-15**: production and staging will both run as Docker Compose stacks on a self-managed VPS,
> and Render leaves the promotion path. Nothing has migrated yet, so the Render details below
> describe the environments that exist **today** — treat them as current state, not as the target.
> It should be rewritten as the migration lands, not before. (Local, CI, CORS and secret-name
> details were re-checked against the code on 2026-09-24.)

## 1. Purpose

This matrix documents **all environments** that touch the Lakira backend and how they are configured:

- Base URLs and Render service identifiers,
- Database and Redis details,
- Secrets / environment variables,
- Contract-fixture seed data.

Treat this as the **single source of truth** when wiring CI and Render.

> Special Note for Codex: When asked to “run tests in CI” or “deploy to staging”, read this file first to understand which URLs and secrets to use.

---

## 2. Backend Environments Overview

### 2.1 Summary Table

| Env       | Purpose                                                 | Backend Host / Base URL                                                          | DB Name              | Redis                                                                        |
| --------- | ------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------- |
| `local`   | Dev machine / Docker Compose                            | `http://localhost:5000` (`npm run dev`); `http://localhost:8001` (Compose `app`) | `lakira_development` | `redis://localhost:6379`                                                     |
| `ci`      | GitHub Actions test & contract pipelines                | `http://localhost:4000` (service container)                                      | `lakira_ci`          | `redis://localhost:6379`                                                     |
| `staging` | Public “portfolio” environment on Render                | `https://lakira-backend-staging.onrender.com`                                    | `lakira_stage`       | Managed Redis (required: `REDIS_REQUIRED` defaults to `true` outside `test`) |
| `prod`\*  | Production (CI job exists; service not yet provisioned) | `TBD` (no production web-service URL yet)                                        | `lakira_prod`        | Managed Redis (required)                                                     |

\* CI already has a `deploy_production` job (runs on `main`, behind the `production` GitHub environment), off until the variable `PRODUCTION_DEPLOY_ENABLED` is `true` (§ 6). No production service is provisioned yet, and ADR-0042 moves it to a VPS.

### 2.2 FE-Consumable Backend Contract (Authoritative Values)

FE standard (agreed): `API_URL` and `NEXT_PUBLIC_API_BASE_URL` must be equal for the same environment.

| FE env target         | `API_URL`                                            | `NEXT_PUBLIC_API_BASE_URL`                           | Backend health URL                                          | Notes                                                           |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------- |
| `local`               | `http://localhost:5000/api/v1`                       | `http://localhost:5000/api/v1`                       | `http://localhost:5000/api/v1/health`                       | Local FE + `npm run dev`; use port `8001` for the Compose `app` |
| `preview` / `staging` | `https://lakira-backend-staging.onrender.com/api/v1` | `https://lakira-backend-staging.onrender.com/api/v1` | `https://lakira-backend-staging.onrender.com/api/v1/health` | Use this concrete value in FE CI and Vercel Preview             |
| `prod`                | `TBD`                                                | `TBD`                                                | `TBD`                                                       | Production backend service URL not available yet                |

Related secret names:

- Backend CI/CD: `STAGING_BASE_URL`
- FE CI/CD (recommended): `STAGING_API_BASE_URL` mapped to both FE runtime vars

`TBD` follow-up question: what is the production backend web-service base URL (including `/api/v1`) once production is provisioned?

---

## 3. Local Environment

**Use case:** Day-to-day development and manual API exploration.

- **Backend:**
  - `npm run dev`: `http://localhost:5000` (`PORT`, default `5000`)
  - Compose `app` service: `http://localhost:8001` (host 8001 → container 5000; host 5000 collides
    with AirPlay Receiver on macOS). Bound to `127.0.0.1`; set `APP_BIND_ADDRESS=0.0.0.0` in the
    shell or `.env` to reach it from another device. Compose reads that variable, the app never
    does (`proxy-trust-and-xss-clean` D-03)
  - Port `4000` is only the test/contract server (`npm run start:test`)
- **Database (Postgres):**
  - Image: `postgres:18` (see the note below — same major everywhere)
  - Host: `localhost`. Compose publishes every service on `127.0.0.1` only, the `app` included
    unless `APP_BIND_ADDRESS` says otherwise
  - Port: `5432`
  - DB name: `lakira_development`
  - User: `lakira_user`
  - Password: `lakira_password` (all from `.env.example`; a fork's bootstrap replaces it with a
    generated one)
- **Redis:**
  - URL: `redis://localhost:6379`
- **Environment variables (example):**
  - `DEVELOPMENT_DATABASE_URL=postgresql://lakira_user:lakira_password@127.0.0.1:5432/lakira_development`
    (or `DB_USER` / `DB_PASSWORD` / `DB_NAME`)
  - `REDIS_HOST=127.0.0.1`, `REDIS_PORT=6379`
  - `JWT_SECRET=<a long random secret>` — the app reads only `JWT_SECRET`
  - `NODE_ENV=development`
    Seeding / fixture notes:

- Use `npm run seed:contract-tests` when you need deterministic API fixtures for contract/smoke runs.
- Use a dedicated test user (e.g. `test@lakira.local`) shared across automated tests.

---

## 4. CI Environment (GitHub Actions)

**Use case:** the `Lakira Backend CI` workflow (`checks` and `security_delta` in parallel; `unit`, `integration` and `contract_local` after `security_delta`).

- **Backend runtime:**
  - Runs inside the `contract_local` job using `npm run start:test` on `http://localhost:4000`.
    Schemathesis runs against it on the `gate` profile (#370).
- **Postgres service (CI):**
  - Image: `postgres:18`
  - Host (from runner steps): `localhost` (GitHub Actions maps the service port to 127.0.0.1)
  - Hostname inside another container job: `postgres`
  - Port: `5432`
  - DB name: `lakira_ci`
  - User: `postgres`
  - Password: `postgres`

> **Postgres version is pinned to the same major everywhere: `postgres:18`.** Render's managed
> Postgres runs 18, so dev Compose and the CI services both match it. Before 2026-08-23 these were 17 / 17 / 15 respectively — the gate
> that decides whether a change merges ran two majors behind production.
>
> The images are deliberately **not** the `-alpine` variant. Alpine is musl-based and Render is
> glibc, and Postgres takes text collation from the OS locale, so the two order text differently:
>
> ```text
> musl  : Apricot, Banana, apple, banana, cherry   <- codepoint order
> glibc : apple, Apricot, banana, Banana, cherry   <- dictionary order
> ```
>
> The API exposes `?sort=name` on a text column and cursor pagination keys on that ordering, so a
> musl/glibc split would return different pages in CI than in production. Redis keeps `-alpine`
> (`redis:7-alpine`) — it has no collation semantics, so only the pin consistency matters.

- **Redis service (CI):**
  - Image: `redis:7-alpine`
  - Host: `localhost` (use `redis` only if the job itself runs inside a container)
  - Port: `6379`
- **Key env vars in CI jobs:**
  - `DATABASE_URL=postgres://postgres:postgres@localhost:5432/lakira_ci`
  - `DB_HOST=localhost`
  - `DB_PORT=5432`
  - `DB_USER=postgres`
  - `DB_PASSWORD=postgres`
  - `DB_NAME=lakira_ci`
  - `REDIS_URL=redis://localhost:6379`
  - `NODE_ENV=test`
  - `JWT_SECRET`, a plain value of 39 characters
  - `DISABLE_RATE_LIMITING=true` in `security_delta`, `unit`, `integration` and `contract_local`, so the suites and Schemathesis see 2xx/4xx responses instead of global 429 throttles. Leave unset in other environments to keep production limits enforced.
  - `ALLOW_TEST_HTTP_SERVER=true` is injected by `npm run start:test` so the HTTP server can bind to port `4000` even in `NODE_ENV=test`.

These jobs read no GitHub secret. Their values protect a database that lives as long as the job, and a run from a
fork or from Dependabot gets no secrets
([ADR-0145](../explanation/decisions/adr-0145-a-secret-reaches-one-step-and-an-action-is-pinned.md)).

Contract fixtures in CI:

- `contract_local` runs `npm run seed:contract-tests` as an explicit step, writing
  `tmp/contract-seed.json`. Schemathesis reads `primaryUser.token` from it for
  `SCHEMATHESIS_LOCAL_TOKEN`, and `tests/contract/hooks/seeded_ids.py` reads the seeded IDs and
  the prepared people, one for each request that needs a password, a link or a session (#248).
  Without the file the run fails with `No prepared person left`, so keep the seed step ahead of it.

> Special Note for Codex: Default GitHub Actions jobs run directly on the Ubuntu host, so reference `localhost` for `DATABASE_URL`/`REDIS_URL` (ports are forwarded from the service containers). Only use the container hostnames (`postgres`, `redis`) when the workflow job itself runs inside another container. Always keep `DATABASE_URL` as the source of truth and export `DB_*` variables only when a tool (e.g., `sequelize-cli`) still expects discrete fields.

---

## 5. Staging Environment (Render)

**Use case:** Public, stable environment for recruiters, FE integration, and staging contract tests.

- **Platform:** Render PaaS
- **Service (example):**
  - Service name: `lakira-backend-staging`
  - Region: `singapore` (example; pick closest to Jakarta)
- **Backend URL:**
  - Active web service: `https://lakira-backend-staging.onrender.com`
  - Active API base URL: `https://lakira-backend-staging.onrender.com/api/v1`
  - Custom domain: `TBD` (not configured in docs yet)
- **Health endpoint:**
  - `GET /api/v1/health` → 200 + `{ "status": "ok" }`

- **Database:**
  - Hosted Postgres on Render or managed provider
  - DB name: `lakira_stage`
  - Connection string stored as:
    - `DATABASE_URL` Render env var.

- **Redis (required):** `REDIS_REQUIRED` defaults to `true` outside tests. The app still starts and
  answers without Redis, retries for about 30 seconds, then stops with exit `1`, and Render restarts it.
  `false` keeps it up instead ([`configuration.md` § Redis](configuration.md#redis)).
  - Connection string stored as the `REDIS_URL` Render env var.

- **Important environment vars on Render (staging):**
  - `NODE_ENV=staging`
  - `DATABASE_URL=postgres://.../lakira_stage`
  - `REDIS_URL=redis://...`
  - `JWT_SECRET=...` (the app reads only `JWT_SECRET`; give staging its own value, of at least 32
    characters: startup refuses a shorter one in staging and production)
  - `PORT=10000` (Render default) → app should bind to `0.0.0.0:${PORT}`
  - `RABBITMQ_ENABLED=false`, or unset: no worker runs here (§ 7)

### 5.1 CORS Expectations for FE (Guidance Only, No Code Change)

Current backend behavior in `mountHttpPipeline` (`src/shared/middleware/http-pipeline.ts`):

- `origin`: the `CORS_ORIGIN` allowlist — a comma-separated list of origins, trimmed
  (ADR-0034), each kept as its origin and refused at startup if it is not one (ADR-0088);
  defaults to `http://localhost:3000` when unset.
- `credentials: true`.
- `methods`: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`.

Recommended FE alignment guidance:

| FE surface          | Expected CORS origin to allow         | Notes                                                                                                                                                     |
| ------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local FE dev        | `http://localhost:3000`               | Matches backend default today                                                                                                                             |
| FE preview (Vercel) | Preview domain(s) for active branches | List each origin in `CORS_ORIGIN`, comma-separated. No wildcards. Each entry is kept as its origin, so case and a trailing slash do not matter (ADR-0088) |
| FE production       | Final FE production domain            | `TBD` until FE production domain is finalized                                                                                                             |

How staging is deployed (ADR-0090): only by CI. A push to `staging` runs the tests, then
`npm run migrate:staging:ci`, then the deploy hook, then the smoke tests. Nothing else deploys it,
and nothing else migrates it.

Render settings on the staging web service (Render reads none of this; `render-settings-doc.test.ts`
holds the table to `package.json` and the workflow, #272):

| Setting        | Value                                            | Why                                                                                     |
| -------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Branch         | `staging`                                        | The branch `deploy_staging` runs on                                                     |
| Auto-Deploy    | Off                                              | With it on, Render deploys every push before CI has tested it, and races CI's migration |
| Start Command  | `npm run start:staging`                          | Starts the server and runs no migration: CI migrates first (ADR-0090)                   |
| `NODE_VERSION` | `24`, or unset so Render reads `.nvmrc`          | The Node the image and CI run                                                           |
| Database URL   | Render's **internal** URL for staging's Postgres | The external one is for CI's migration (`STAGING_DATABASE_URL`)                         |

Nothing migrates staging or production by hand: the hand-run `migrate:staging*` and
`migrate:production*` scripts were removed in #319. A rollback that cannot wait for a forward
migration follows [roll back a remote migration](../how-to/ci-cd/roll-back-a-remote-migration.md).

GitHub secrets for staging deploy, each set only on the steps that use it (ADR-0145):

- `STAGING_DATABASE_URL` – the staging Postgres's **external** URL. CI migrates from GitHub's
  runners, which cannot reach the internal one.
- `RENDER_STAGING_DEPLOY_HOOK_URL` – Render deploy hook URL, whole, with its `?key=`: CI appends
  `&ref=<commit>` so Render deploys the commit the run tested.
- `STAGING_BASE_URL` – e.g. `https://lakira-backend-staging.onrender.com/api/v1`
- `STAGING_SMOKE_EMAIL`, `STAGING_SMOKE_PASSWORD` – the staging smoke account the smoke suite
  logs in as (ADR-0095). Required: without them the staging smoke and the production gate fail.
- (Optional) `RENDER_API_KEY` / `RENDER_SERVICE_ID` – if you move from deploy hooks to Render API/CLI deployments.

Staging verification:

- `npm run test:smoke` reads `SMOKE_BASE_URL` (falling back to `STAGING_BASE_URL`), and
  `SMOKE_EMAIL` and `SMOKE_PASSWORD` for its login round trip, which CI requires (ADR-0095). No
  stored token, no fixtures. See `tests/smoke/run-smoke.mjs` and
  [the pre-production sequence](../how-to/ci-cd/run-the-pre-production-smoke-sequence.md).

Seed / fixture policy:

- Use synthetic data only.
- Seed a dedicated test account (e.g. `staging-tester@lakira.app`) for contract tests.
- Run seeds as part of staging DB migrations or a separate one-off script.

### 5.2 When staging stops working

`staging-check.yml` signs in to staging every day at 20:17 UTC. While that fails, an issue named "Staging is not working"
is open ([ADR-0135](../explanation/decisions/adr-0135-staging-is-checked-every-day.md)). Its run says which step failed:

| What failed                                                                 | What it usually means                                  | Start at |
| --------------------------------------------------------------------------- | ------------------------------------------------------ | -------- |
| `Target never became reachable`                                             | The database expired, or the web service is stopped    | Step 1   |
| "Run DB migrations", in a deploy, with `Connection terminated unexpectedly` | The database expired, or `STAGING_DATABASE_URL` is old | Step 1   |
| `readiness`                                                                 | The database or Redis is not answering; it says which  | Step 1   |
| `session: log in`, got 500                                                  | The database has no tables                             | Step 4   |
| `deployed release matches expected commit`                                  | The last promotion was not deployed                    | Step 4   |
| `session: log in`, got 401                                                  | The smoke account is missing, or its password differs  | Step 5   |
| `session: log in`, got 429                                                  | Too many attempts; wait 15 minutes                     | Step 6   |
| The smoke step timed out after 10 minutes                                   | Staging takes requests and hardly answers              | Step 1   |
| A `SMOKE_` setting `is required` or `are required`                          | A GitHub secret is missing; staging may be fine        | Step 5   |

**"The daily staging check could not run" is another issue** (#551). The check failed before it asked staging anything, so
it says nothing about staging, which may be fine: nobody is watching it until a check runs. It is usually a hiccup of
GitHub or npm. Read the failed step in the run, then run the check again (step 6). If it fails again, the cause is in the
checkout or the install, on the `staging` branch. It leaves an open "Staging is not working" open.

**The usual cause is the free Postgres.** Render ends a free one 30 days after it is created, and deletes it 14 days
later. It was replaced on 2026-08-23, 2026-11-07 and 2026-12-24, so this one ends around **2027-01-23**. Update that date
when you replace it. A paid instance does not expire.

1. **Look at the database on Render.** If it expired, create a new one: PostgreSQL 18, in Singapore, the web service's
   region. Render allows one free database at a time, so delete the old one first. If it is running, go on to step 2:
   setting the same URLs again does no harm.
2. **Put its internal URL on the web service,** in `STAGING_DATABASE_URL`, or in `DATABASE_URL` if that is the one set.
   Remove `DB_USER`, `DB_PASSWORD` and `DB_NAME` if they are there: they win over the URL. Saving a setting can make
   Render deploy by itself; that does not finish the job, step 4 does.
3. **Put its external URL in the GitHub secret.** The command asks for the value. The external host ends in
   `.singapore-postgres.render.com`; the internal one has no domain.

   ```bash
   gh secret set STAGING_DATABASE_URL
   ```

4. **Re-run the failed staging run.** It migrates, deploys and smokes. **A deploy that Render starts is not enough:** it
   runs no migration, and `/health` and `/ready` then answer 200 on a database with no tables.

   ```bash
   gh run list --workflow backend-ci.yml --branch staging --limit 10 --json event,conclusion,databaseId,headSha --jq 'map(select(.event != "pull_request"))[0]'
   gh run rerun <databaseId> --failed
   ```

   The first command skips the run of a release pull request, which is listed under `staging` too and deploys nothing.

   GitHub refuses to re-run a run older than 30 days, and a run that passed has nothing to re-run. Start a new one
   instead, which runs every check first:

   ```bash
   gh workflow run backend-ci.yml --ref staging
   ```

5. **Create the smoke account again.** A new database has none, so the smoke fails at its log-in until you do. Follow
   ["a smoke account, once per environment"](../how-to/ci-cd/run-the-pre-production-smoke-sequence.md#before-you-start-a-smoke-account-once-per-environment),
   with the address and password that `STAGING_SMOKE_EMAIL` and `STAGING_SMOKE_PASSWORD` hold. If they are lost, choose
   new ones and set both secrets. `STAGING_BASE_URL` is the third secret the check needs.
6. **Run the check.** It closes the issue when it passes:

   ```bash
   gh workflow run staging-check.yml
   ```

To see the alert work while staging is healthy, start the check with `-f drill=true`, then run it again without.

---

## 6. Production Environment (not yet provisioned)

CI has a `deploy_production` job (runs on `main`, needs `checks`, `tests`, `contract_local` and
`image_smoke`, behind the `production` GitHub environment's approval gate), but no production service exists yet. ADR-0042 will put it on
the VPS rather than Render.

**The job is off until the repository variable `PRODUCTION_DEPLOY_ENABLED` is `true`**
([ADR-0161](../explanation/decisions/adr-0161-a-release-is-checked-by-its-files-and-main-starts-from-staging.md)). Until then a
[release to `main`](../how-to/ci-cd/release-to-main.md) runs the tests, and GitHub shows both production jobs as skipped. Before you set it:

- [ ] The server exists, and the deploy step reaches it.
- [x] The `production` environment exists, with a required reviewer and limited to `main` (#508). A fork has to
      [create it](branch-protection.md#setting-them-again) first: a run would create it without either.
- [ ] Every secret below is set, and the smoke account exists.
- [ ] The frontend's `main` sends the refresh cookie when a user switches organization
      ([ADR-0120](../explanation/decisions/adr-0120-an-organization-switch-rotates-the-callers-session.md)). Without it, every
      switch is refused.
- [ ] The job worker is deployed, or the queue stays off (§ 7).

- **Backend URL:** `TBD` (production service URL not available yet)
- **Database:** `lakira_prod` with stricter access controls.
- **Secrets the `deploy_production` job reads:** `RENDER_PRODUCTION_DEPLOY_HOOK_URL`, `PRODUCTION_DATABASE_URL`, and staging's `STAGING_BASE_URL`, `STAGING_SMOKE_EMAIL` and `STAGING_SMOKE_PASSWORD` for its pre-deploy gate.
- **Secrets the `smoke_production` job reads** (#319), as **repository** secrets: the job has no
  `environment:`, so it cannot read the `production` environment's own secrets, and giving it one
  would ask for a second approval. `PRODUCTION_BASE_URL` (the API base, ending
  in `/api/v1`), and `PRODUCTION_SMOKE_EMAIL` and `PRODUCTION_SMOKE_PASSWORD`, a dedicated
  production account the smoke logs in as, as staging's does (ADR-0095). Create the account and
  all three before the first production deploy: without them the job fails after the deploy.
- **Contract tests:** You may run **read-only** contract tests against prod, but **avoid destructive requests** (no DELETE / PUT that modify data) unless using a dedicated prod test tenant.
- **`NODE_ENV`:** the production image defaults it to `production`
  ([ADR-0050](../explanation/decisions/adr-0050-production-image-defaults-node-env.md)), so a
  container that sets nothing still gets every production startup refusal. A staging container must
  set `NODE_ENV=staging` explicitly; forgetting it fails safe, under production rules.
- **Emailed links:** set `FRONTEND_VERIFY_URL`, `FRONTEND_RESET_URL`, `FRONTEND_INVITE_URL` and
  `FRONTEND_EMAIL_CHANGE_URL` to the frontend's pages before the first deploy, for the server and
  for the worker. Startup refuses one that is unset or points at localhost
  ([`configuration.md` § Email](configuration.md#email)).

Document those here once created.

---

## 7. The job worker

**No deployed environment runs the job worker (`src/worker.ts`), and no step of the pipeline deploys it.** Render's free
plan has no background workers, and the production server does not exist yet (§ 6). CI builds the image and starts the
worker from it, so it is ready to run (`image_smoke`, [`pipeline-overview.md`](ci-pipeline/pipeline-overview.md)).

- **Until it is deployed,** `RABBITMQ_ENABLED` stays `false` on staging and production, its default. The API then sends each
  email itself. Turned on with no worker, the API queues the emails, and nobody receives them.
- **Whoever sets up production adds it:** a second service from the API's own image, started with
  `node --import ./dist/instrument.js dist/worker.js`, and a deploy step beside the API's ([ADR-0040](../explanation/decisions/adr-0040-worker-process-deployment-topology.md),
  [ADR-0042](../explanation/decisions/adr-0042-vps-compose-deployment-topology.md)). The queue is turned on after the worker
  is consuming. Issue #493 tracks it.
- **Load the alerts before the queue is turned on.** `NoWorkerForJobs` is the one that says a worker is missing
  ([turn on observability § 6](../how-to/operations/turn-on-observability.md#6-the-alerts)).
