# Commands

Every script in `package.json` is on this page, and every `npm run` on it exists:
`__tests__/unit/commands-doc.test.ts` fails otherwise, so update this page in the same change as
any script. Node 24 (`.nvmrc`) is the supported
version and what CI runs; migrations also work on newer runtimes since sequelize-cli paths are
passed explicitly rather than through a `.sequelizerc`.

## Daily loop

```bash
docker compose up -d db redis mailpit   # infrastructure; mail at http://localhost:8025
npm run migrate:development     # apply migrations
npm run dev                     # tsx watch, port 5000
```

| Command                                                | Does                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run dev`                                          | Dev server with hot reload                                                                                                                                                                                                                                                                                   |
| `npm run build`                                        | Compile to `dist/` and rewrite path aliases                                                                                                                                                                                                                                                                  |
| `npm run docker:build`                                 | Build the production `Dockerfile` as `lakira-backend:local`, without the cache, so that Alpine's latest fixes are in it (ADR-0147). The image defaults to `NODE_ENV=production` (ADR-0050)                                                                                                                   |
| `npm run docker:smoke`                                 | Build the production image and check it by running it: non-root, runtime dependencies only, no package manager, production default, `/health` and `/ready`, clean stop, and the worker consuming from a real broker and stopping cleanly. Needs Docker and curl only. CI runs it as `Image Smoke` (ADR-0055) |
| `npm start`                                            | Production server from `dist/`                                                                                                                                                                                                                                                                               |
| `npm run worker`                                       | RabbitMQ consumer process (`worker:dev` for watch mode)                                                                                                                                                                                                                                                      |
| `docker compose --profile observability up -d grafana` | The local Grafana, at <http://localhost:3001> ([how to](../how-to/development/see-traces-and-metrics-locally.md))                                                                                                                                                                                            |

## Quality gates

Run these before pushing; CI runs the same four.

| Command                      | Does                                    |
| ---------------------------- | --------------------------------------- |
| `npm run lint`               | ESLint (`lint:fix` to autofix)          |
| `npm run typecheck`          | `tsc --noEmit`                          |
| `npm run format:check`       | Prettier (`format:write` to fix)        |
| `npm run docs:openapi:check` | Regenerate, validate, and fail on drift |

## Tests

```bash
npm run db:migrate:test   # once, and after every new migration; npm test does not migrate
npm test                  # unit, then integration — the canonical order
```

| Command                                | Needs              | Does                                      |
| -------------------------------------- | ------------------ | ----------------------------------------- |
| `npm run test:unit`                    | —                  | Unit suites, no database, across workers  |
| `npm run test:integration`             | Postgres, RabbitMQ | Full wiring against a real DB             |
| `npm run test:e2e`                     | Postgres           | End-to-end                                |
| `npm run test:coverage`                | Postgres, RabbitMQ | Both layers with coverage                 |
| `npm run integration:local`            | Postgres, RabbitMQ | Migrate the test DB, then integration     |
| `npm run test:unit:security-framework` | —                  | Validates the security audit docs' schema |

The integration suites that need Redis are skipped unless `ENABLE_REDIS_INTEGRATION=true`, which CI sets.

A single file:

```bash
npx jest --runInBand --selectProjects unit -- path/to/file.test.ts
```

> **Do not run `jest --selectProjects unit integration` in one pass.** Integration needs its DB
> lifecycle; combining the projects under `SKIP_DB_LIFECYCLE=true` produces failures that are an
> artefact of the invocation, not real. Use `npm test`, which runs them in sequence.

### Contract tests

Require a built server on port 4000 plus seeded fixtures. `contract:local:*` orchestrates all of
it; the `test:contract:*` scripts assume a server is already up.

| Command                                    | Does                                                                                                                                                                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run contract:local:quick`             | Build, seed, boot, run Schemathesis (fastest profile)                                                                                                                                                                  |
| `npm run contract:local:gate`              | Profile used as the CI gate                                                                                                                                                                                            |
| `npm run contract:local:full`              | Full fuzzing profile                                                                                                                                                                                                   |
| `npm run test:smoke`                       | Smoke-test a deployed environment (`SMOKE_BASE_URL`), with a login round trip when `SMOKE_EMAIL` and `SMOKE_PASSWORD` are set: [the pre-production sequence](../how-to/ci-cd/run-the-pre-production-smoke-sequence.md) |
| `npm run test:contract:schemathesis:local` | Schemathesis only, against a running server, on `quick` unless `SCHEMATHESIS_LOCAL_PROFILE` names another; CI runs its `:gate` form                                                                                    |
| `npm run seed:contract-tests`              | Write deterministic fixtures to `tmp/contract-seed.json`                                                                                                                                                               |

Schemathesis needs Python ≥ 3.11. On 3.11 use 3.11.8 or newer: an older one, such as Debian 12's 3.11.2, has a bug that
can fail a run with several workers (`full`, `exploratory`) at random:

```bash
python3.12 -m venv .venv-schemathesis
.venv-schemathesis/bin/pip install -r tests/contract/schemathesis/requirements.txt
```

A green run does not test every limit of a value: [what it leaves out](../how-to/ci-cd/daily-pipeline-playbook.md#what-a-green-run-leaves-out).

To send only some operations, name them as the spec does: `SCHEMATHESIS_LOCAL_ENDPOINTS`, or `SCHEMATHESIS_STAGING_ENDPOINTS` for
the staging run, takes a list such as `GET /metrics,PUT /metric-settings/{id}`. It replaces the default tags, and a name the spec
does not have stops the run before a request is sent.

## Migrations

Scripts are named after the **full** environment (`development`, not `dev`):

| Command                                | Does                             |
| -------------------------------------- | -------------------------------- |
| `npm run migrate:development`          | Apply pending migrations         |
| `npm run migrate:development:undo`     | Roll back the last migration     |
| `npm run migrate:development:undo:all` | Roll back everything             |
| `npm run db:migrate:test`              | Migrate the test DB (used by CI) |

`npm run migrate` and `npm run migrate:undo` are unqualified aliases that target **development**.

Nothing migrates staging or production by hand: the hand-run scripts that read a local
`.env.staging` or `.env.production` were removed in #319. A rollback that cannot wait for a forward
migration follows [roll back a remote migration](../how-to/ci-cd/roll-back-a-remote-migration.md).

> Earlier documentation referenced `npm run migrate:dev` and `npm run migrate:undo:dev`. Those
> scripts have never existed — the correct names are above.

## Security

| Command                          | Does                                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm run security:delta:check`   | Dependency vulnerability delta, with the findings accepted in `security/accepted-findings.json` marked       |
| `npm run security:gate:evaluate` | Evaluate findings against `security/ci-gate-policy.json`                                                     |
| `npm run security:delta:gate`    | Both, in order                                                                                               |
| `npm run security:audit:init`    | Scaffold a dated audit run from the template                                                                 |
| `npm run security:audit:seed`    | Create a database on this machine for the audit's probes, with two organizations. Refuses any other host     |
| `npm run security:audit:probe`   | Test the local API with it: `-- <probe>` for one ([steps](../how-to/security/test-the-security-controls.md)) |

## Documentation

| Command                         | Does                                                                        |
| ------------------------------- | --------------------------------------------------------------------------- |
| `npm run docs:openapi:generate` | Regenerate, normalise, and validate the OpenAPI spec                        |
| `npm run docs:openapi:validate` | Validate the spec on disk without regenerating it                           |
| `npm run docs:openapi:check`    | Regenerate, validate, and fail if it differs from the index or is untracked |

The spec is a build artifact — see [`api/README.md`](./api/README.md).

## Issue tracker

| Command                          | Does                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------- |
| `npm run labels:sync`            | Print what would make the repository's labels match `.github/labels.json`    |
| `npm run labels:sync -- --apply` | Create, update and delete labels to match; a label the file omits is deleted |

Needs the GitHub CLI signed in. See [`issue-tracker.md`](./issue-tracker.md).

## Releases

| Command                   | Does                                                                                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run release:prepare` | Set the next version number and write its part of `CHANGELOG.md`. Say which: `-- patch`, `-- minor`, `-- major` or a greater `-- x.y.z`. Run it on a new branch from `dev`; it commits nothing |
| `npm run release:notes`   | Print what a version's release page says: `-- 0.2.0`                                                                                                                                           |

The steps are in [`release-to-main.md`](../how-to/ci-cd/release-to-main.md).

## Other scripts

Less common, but real — several are what CI or deployment calls.

| Command                                                                  | Does                                                                       |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `npm run start:test`                                                     | Run the built server for tests (`ALLOW_TEST_HTTP_SERVER=true`); used by CI |
| `npm run start:staging`                                                  | Run the built server with `NODE_ENV=staging`; CI migrates first (ADR-0090) |
| `npm run test:dev`                                                       | Jest in watch mode against local Postgres                                  |
| `npm run test:unit:coverage` / `npm run test:integration:coverage`       | One project with coverage thresholds; used by CI                           |
| `npm run lint:tests`                                                     | ESLint over `__tests__/` only                                              |
| `npm run jest`                                                           | The ESM Jest launcher the `test:*` scripts call; not usually run directly  |
| `npm run test:contract:schemathesis:local:{quick,gate,full,exploratory}` | Schemathesis at one profile, against a running server                      |
| `npm run contract:local:exploratory`                                     | Build, seed, boot, run Schemathesis at the exploratory profile             |
| `npm run test:contract:schemathesis:staging`                             | Schemathesis against staging                                               |
| `npm run migrate:test`                                                   | Apply migrations to the test database (`.env.test`)                        |
| `npm run migrate:{staging,production}:ci`                                | Apply migrations in CI/deploy, env from the platform                       |
| `npm run migrate:test:undo`                                              | Undo the last migration in the test database                               |
| `npm run migrate:undo:all` / `npm run migrate:test:undo:all`             | Undo **every** migration — destructive                                     |

## Git hooks

Managed by husky (`core.hooksPath` is `.husky/_`; `npm run prepare` re-installs them).

| Hook         | Runs                                                                          |
| ------------ | ----------------------------------------------------------------------------- |
| `pre-commit` | Rejects staged `.env*` files (except `*.example`), then `npm run lint-staged` |
| `commit-msg` | `commitlint --edit` against `commitlint.config.mjs`                           |

`commit-msg` enforces Conventional Commits. It rejects a malformed message, not a wrong one — see
`.claude/rules/workflow.md` for why a commit message is written to a file and applied with
`git commit -F <path>` rather than pasted at the prompt.
