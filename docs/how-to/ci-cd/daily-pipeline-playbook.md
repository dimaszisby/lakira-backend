# CI/CD Developer Simplified Guide

This guide explains how Lakira Backend’s automation works and what a junior developer should do locally before committing or opening a pull request. Use it as a quick reference when contributing new features or fixing bugs.

## 1. Pipeline Overview

1. **Static Checks (job: `checks`)**
   - `npm run lint` (covers `__tests__/**` too; `npm run lint:tests` is a faster local subset, not a CI step)
   - `npm run format:check`
   - `npm run typecheck`
   - `npm run docs:openapi:check`
2. **Security Delta Gate (job: `security_delta`)**
   - `npm run test:unit:security-framework`
   - `npm run security:delta:check`
   - `npm run security:gate:evaluate`
   - Uploads artifacts from `tmp/security/*` as CI artifact `backend-security-delta`.
   - Soft gate rule: CI fails on unresolved **High/Critical** findings only.
3. **Unit and Integration Tests (jobs: `unit` and `integration`, side by side, each needs
   `security_delta`)**
   - `unit`: `npm run test:unit:coverage`, no service containers
   - `integration`: `npm run db:migrate:test`, then `npm run test:integration:coverage`
   - These are the runs that enforce the coverage thresholds in `jest.config.mjs` (unit ≥ 60 %
     statements / ≥ 40 % branches / ≥ 55 % functions / ≥ 60 % lines; integration ≥ 70 / 45 / 70 /
     70), each selected by the `JEST_COVERAGE_PROJECT` its script sets. Each suite runs once.
   - Artifacts: `backend-coverage-unit` and `backend-coverage-integration`
   - The job `Unit & Integration Tests` (`tests`) is the required check: it passes only when both
     passed, and fails, not skips, when either fails (ADR-0081). Read the failing suite's own job
4. **Contract Tests (job: `contract_local`, needs `security_delta`)**
   - Seeds fixtures, boots the built server, runs Schemathesis against the spec on the `gate`
     profile: the spec's examples, then its coverage and fuzzing phases, with a fixed seed (#370).
     It runs alongside the test suites.
5. **Image smoke (job: `image_smoke`)**
   - `scripts/image-smoke.sh` builds the production image and runs it, the API and the worker
     (ADR-0055). Locally: `npm run docker:smoke`
6. **Deploy (`deploy_staging` → `smoke_staging` on `staging`; `deploy_production` on `main`)**, each
   needing `checks`, `tests`, `contract_local` and `image_smoke` (#392). The production job is off for now:
   [release to `main`](release-to-main.md)

`checks`, `security_delta` and `image_smoke` run in parallel; the test jobs and `contract_local` wait
for `security_delta` only. A failure in any job blocks the jobs that need it, so nothing deploys
unless every one of them passed.

## 1.1 Security Gate Quick Reference

- Run locally before PRs that touch backend behavior or security-sensitive code:
  - `npm run test:unit:security-framework`
  - `npm run security:delta:gate`
- Main generated files:
  - `tmp/security/security-delta-report.json`
  - `tmp/security/security-gate-result.json`
  - `tmp/security/npm-audit-production.json`
- CI artifact name:
  - `backend-security-delta`
- Detailed references:
  - `docs/how-to/security/README.md`
  - `docs/how-to/security/run-a-security-audit.md`
  - `docs/how-to/security/release-delta-sop.md`
  - `docs/reference/security/ci-gate-policy.json`

## 1.2 Production Release Security Delta (Mandatory)

CI runs the security delta on `staging`'s commit and on the release pull request. Read its result and put it in that pull request:

- the steps: [release to `main`](release-to-main.md#steps)
- the rules: `docs/how-to/security/release-delta-sop.md`

GitHub requires a pull request and three checks before a merge, and no review:
[`branch-protection.md`](../../reference/branch-protection.md). `security_delta` is not one of the three, but
`Unit & Integration Tests` fails when it does.

## 2. Local Pre-Commit / Pre-PR Checklist

Before committing or opening a PR:

1. `npm install` (after pulling main) to stay aligned with lockfile.
2. `npm run lint` – ensure repo-wide ESLint passes.
3. `npm run lint:tests` – quickly validate the Jest env guardrail.
4. `npm run format:write` – fix formatting locally before `format:check` runs in CI.
5. `npm run typecheck` – catch TS errors.
6. `npm run test:unit` (always) and `npm run test:unit:coverage` when you need the coverage thresholds checked — only the `:coverage` scripts enforce them.
7. `npm run test:integration` when persistence, HTTP wiring, or migrations are touched.
8. For API/schema updates: `npm run docs:openapi:check` and commit spec changes if needed.
9. Run `npm run test:unit:security-framework` after changing security templates/scripts/policies.
10. Run `npm run security:delta:gate` for backend/security-impacting changes.
11. Stage files and let Husky run `npm run lint-staged` (ESLint + Prettier on staged files) before the commit is created.
12. For production release PRs, follow [release to `main`](release-to-main.md).

Document command outputs or screenshots in the PR description for easier reviewer triage.

## 3. Developer Environment Expectations

- **Node/npm**: Node 24.x LTS (matches `.nvmrc`, `.node-version`, `package.json "engines"` and the Dockerfiles); use `nvm use` or `asdf` to stay aligned with CI.
- **Env files**: `.env.test` for local tests; other environments handled via `dotenv` scripts.
- **Databases**: Unit/static checks do not require DB access; integration tests expect Postgres/Redis reachable using the values in `.env.test`.
- **Tooling**: Husky is installed via `npm install` (`prepare` script). Disable only with team approval (CI is the source of truth).
- **Dependencies**: Follow the [dependency policy](../../reference/security/dependency-policy.md) — never run `npm audit fix --force`; upgrade runtime libs via PR + full CI evidence; run `npm audit --production` before releasing.

## 4. CI Failure Playbook

| Stage             | Typical Failure Causes                                  | What To Do                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static checks     | Lint/type errors, formatting drift, OpenAPI diffs       | Re-run same command locally, fix, re-run `npm run lint` & `npm run lint:tests`.                                                                                                                                                     |
| Security gate     | Unresolved High/Critical findings, or no scan           | If the job says "The dependency scan did not run", re-run it once npm answers. Otherwise run `npm run security:delta:gate`, inspect `tmp/security/security-gate-result.json`, remediate blockers, then re-run.                      |
| Unit tests        | Missing coverage, flaky mocks, updated business logic   | Add/update suites under `__tests__/unit/**`, ensure `withTestEnv` usage.                                                                                                                                                            |
| Integration tests | DB migrations, Sequelize schema drift, HTTP regressions | Re-run `npm run test:integration`, check migrations and seed data.                                                                                                                                                                  |
| Contract/E2E      | API schema mismatch, environment drift                  | Reproduce with `npm run contract:local:gate` (CI's profile and seed); otherwise rerun `npm run docs:openapi:generate`, refresh contract seeds, export a Schemathesis token (see §7), and ensure `DISABLE_RATE_LIMITING=true` in CI. |

Always push fixes to the same branch; reruns are automatic once CI detects new commits.

## 5. Branching & PR Hygiene

- Branch from `dev` (or the branch the team specifies), named `<type>/<issue>-<slug>` — see `.claude/rules/workflow.md`.
- Align commit messages with the issue/ticket ID when possible.
- Keep PRs small and focused; describe changes + commands you ran.
- If you skip a test due to timeline pressure, note it in the PR and file an issue for it.

## 6. Useful Scripts Reference

| Script                                 | Purpose                                                             |
| -------------------------------------- | ------------------------------------------------------------------- |
| `npm run lint`                         | ESLint full repo                                                    |
| `npm run lint:fix`                     | ESLint auto-fix                                                     |
| `npm run lint:tests`                   | ESLint scoped to `__tests__/**` guardrail                           |
| `npm run format:write`                 | Prettier auto-format                                                |
| `npm run typecheck`                    | TypeScript `--noEmit`                                               |
| `npm run test:unit`                    | Jest unit project                                                   |
| `npm run test:unit:security-framework` | Security framework validation tests (templates/schemas/gate policy) |
| `npm run test:unit:coverage`           | Jest unit coverage                                                  |
| `npm run test:integration`             | Jest integration project                                            |
| `npm run docs:openapi:check`           | Regenerate and diff OpenAPI spec                                    |
| `npm run security:delta:check`         | Generate security delta report + npm audit artifact                 |
| `npm run security:gate:evaluate`       | Evaluate findings against soft gate policy                          |
| `npm run security:delta:gate`          | Run delta check + gate evaluation in one command                    |
| `npm run lint-staged`                  | Pre-commit automation (eslint + prettier on staged files)           |

## 7. Contract Tests + Schemathesis Quickstart

0. **Install the Schemathesis CLI (one-time)**

   ```bash
   python3 -m venv .venv-schemathesis
   source .venv-schemathesis/bin/activate
   pip install -r tests/contract/schemathesis/requirements.txt
   ```

   (Alternatively, point `SCHEMATHESIS_CLI` to an existing global binary.)

   > Shortcut: run `npm run contract:local:full` to execute every step below automatically (build → migrate → seed → start backend → Schemathesis → cleanup). Server logs are written to `tmp/backend-contract.log`. The helper runs on port 4000, matching `.env.test.example` and CI; override with `CONTRACT_LOCAL_PORT`. The helper automatically prefers `.venv-schemathesis/bin/schemathesis` (or any binary pointed to by `SCHEMATHESIS_CLI`), so install the Python virtualenv once using the commands above.

1. **Prep the backend**
   - Run `npm run db:migrate:test`.
   - Start the API with throttling disabled so fuzzing doesn’t hit 429s:  
     `DISABLE_RATE_LIMITING=true ALLOW_TEST_HTTP_SERVER=true npm run start:test`
2. **Seed deterministic data**  
   `npm run seed:contract-tests` writes `tmp/contract-seed.json`: the main user's token, the seeded ids, and the prepared people whose passwords, links and sessions the hook spends, one person per request. A run changes that data, so seed again before the next one.
3. **Export Schemathesis vars**
   ```bash
   export SCHEMATHESIS_LOCAL_TOKEN=$(node -e 'const seed=require("./tmp/contract-seed.json"); if(!seed?.primaryUser?.token) process.exit(1); process.stdout.write(seed.primaryUser.token);')
   export SCHEMATHESIS_LOCAL_BASE_URL=${SCHEMATHESIS_LOCAL_BASE_URL:-http://localhost:4000/api/v1}
   export SCHEMATHESIS_HOOKS=${SCHEMATHESIS_HOOKS:-tests.contract.hooks.seeded_ids}
   ```
   The hook module signs each request in and keeps Hypothesis pointing at seeded IDs; the npm scripts set this env var automatically, but export it when invoking `schemathesis run …` manually. Don't pass the token as `--header`: it would replace the one of each prepared person.
4. **Run suites**
   - Schemathesis: `npm run docs:openapi:generate && npm run test:contract:schemathesis:local:gate`, the profile CI runs. The bare `test:contract:schemathesis:local` runs `quick`, the spec's examples only.
5. **CI parity**  
   In `backend-ci.yml`, the `security_delta`, `unit`, `integration` and `contract_local` jobs set `DISABLE_RATE_LIMITING=true`, and `contract_local` extracts the same token. If a contract job fails, the job log prints the failing case and a `curl` line that reproduces it; inspect the artifacts under `tests/contract/schemathesis/reports/**`, review `tmp/backend-contract.log`, and mirror `npm run contract:local:gate` locally (adjust `CONTRACT_LOCAL_PORT` if needed): the same profile and seed as CI. A run that "lost a worker thread" failed even if every case passed: a Schemathesis worker raised (the traceback is above it in the log), and the operations it held went untested. In Schemathesis 4.4.4 an `allOf` of more than one schema holding an `if` did this (ADR-0107); 4.36.5 reads one.

### Validation expectations during contract runs

- JSON bodies must be valid objects. Sending `""`, `0`, or `null` now triggers the shared guard middleware with a structured `400` before the request reaches Zod; treat that as the expected outcome rather than a crash.
- Metric settings enforce conditional fields. When you turn on `goalEnabled`, also set `goalType` + `goalValue`; when you flip `timeFrameEnabled`, include both `startDate` and `deadlineDate`, with the deadline on a later UTC day (the dates are stored as days). The OpenAPI spec states these with `anyOf` and `if`/`then`, and the day order in the description.
- "API rejected schema-compliant request" is a defect, not an expected 400: the spec admits a value the API refuses. Fix it as ADR-0107 orders: the API accepts the value, or the spec states the refusal as a schema, or in the description with one hook rewrite naming `ADR-0107` (ADR-0104 for the cursor lists).

### When a warning fails the run

Every case can pass and the run still exit 1, with one of these under `Warnings:`. The route
refused (nearly) every request, so nothing checked what it answers when it works (`fail-on` in
`schemathesis.toml`, #248).

| Warning                                                        | Meaning                                                |
| -------------------------------------------------------------- | ------------------------------------------------------ |
| `Missing authentication: … returned only 401/403 responses`    | The request was signed in as nobody, or the wrong user |
| `Missing valid test data: … repeatedly returned 404 responses` | The id it was sent is not in the seeded data           |
| `Schema validation mismatch: … mostly rejected generated data` | It needs a value no generated request can hold         |

1. If the route used to work, it is broken: fix the route.
2. If it is new, give it its data in `scripts/seed-contract-tests.ts`, and use it in
   `tests/contract/hooks/seeded_ids.py`. For a password, a link, a session or a membership, add the
   route to `PERSON_BODY` there: each request then spends one prepared person.
3. Only where that costs too much, name the route in a block of `schemathesis.toml` with
   `warnings = false`, and write down why. The owner decides that in the pull request.

`No prepared … left` means that the run used up the seeded people, or the rows to delete: seed the
database again, or raise that count in the seed script (`PEOPLE_COUNT` for the people).

### When a request would not count

`The query of GET /… is not one the spec allows, so no refusal of it would count` stops the run
(`require_a_judged_answer` in the hook, #543). The tool ignores a refusal of a request that breaks the
spec, so a wrong 400 there would pass. The message names the part of the request:

- **The hook changed it.** Send a value the spec allows. Change a query in `_fit_query`, never by
  assigning `case.query`: the tool then checks it again as text, and takes it for invalid.
- **The tool made it that way,** because it does not follow a rule of the spec. Put the value right in
  `inject_seeded_ids`, and write down which rule.

### What a green run leaves out

The run tests every operation, but not every limit of its values. Schemathesis 4.36.5 says nothing when
it leaves these out (#597):

- **A body with a rule between its fields** (`if` and `then`). The tool builds one body, then changes one
  field at a time. If that one body breaks the rule, all its variations are dropped.
- **A text whose `pattern` lists several characters outside ASCII,** as the pattern of a name does. The tool
  finds no text for it. If the body also has no `example`, it can skip the operation in the `Coverage` phase.

Both still get 15 random requests. The limits themselves, such as the longest text or the highest number,
need a test of our own: "the limits of a metric's and its settings' bodies" in
`__tests__/integration/api/requests-match-the-spec.test.ts` reads them from the spec and sends each one.
Add a route there when its body has either of these.

## 8. Escalation & Support

- **Docs**: `docs/how-to/testing/`, `docs/reference/ci-pipeline/`.
- **Owner**: Backend Platform (the code owner in `.github/CODEOWNERS`). Reach out for CI failures or infrastructure issues.
- **Incident logging**: If an issue reaches `main`/production, record it in `docs/internal/incidents/` with root cause and remediation steps.

Consistently following these steps demonstrates production-grade discipline and builds a strong portfolio narrative around CI/CD ownership.
