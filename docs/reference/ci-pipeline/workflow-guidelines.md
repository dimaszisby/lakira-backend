# Lakira Backend – GitHub Actions Workflow Guidelines

## 1. Purpose

These guidelines define **how to design, write, and maintain** GitHub Actions workflows for the Lakira Backend so that pipelines are:

- Fast and cost-effective,
- Deterministic and reproducible,
- Secure in their handling of secrets,
- Easy to debug and extend.

The workflow files are the source of truth, and [`pipeline-overview.md`](./pipeline-overview.md) lists the jobs. This
page holds the rules they follow, and short examples: where one differs from the workflow, the workflow is right. The
page once copied the whole workflow. The copy went out of date, and advised to cancel a running migration and to deploy
before every check had passed (#551).

---

## 2. General Principles

1. **Pipelines as Code**
   - All CI/CD logic lives in `.github/workflows/*.yml`.
   - Avoid manual, undocumented release steps for anything critical.

2. **Fail Fast, Then Go Deep**
   - Run what does not depend on another job side by side: the tests wait for the security gate, not for lint
     (ADR-0081).
   - A deploy waits for every check.

3. **Deterministic & Idempotent**
   - Tests must not depend on wall-clock time or random data unless explicitly controlled.
   - DB migrations and seeds should be safe to re-run without corrupting data.

4. **Security by Default**
   - Secrets always come from `secrets.*`.
   - No credentials or tokens may be hard-coded in workflows.

5. **Observability**
   - Upload key reports (Jest, Schemathesis) as artifacts.
   - Give each job's artifact a name of its own (`backend-coverage-unit`, `backend-coverage-integration`).
   - Configure timeouts and clear failure points.

---

## 3. Workflow Structure

### 3.1 Naming & Triggers

Use clear workflow names and consistent triggers:

```yaml
name: Lakira Backend CI # promote-dev-to-staging.yml triggers on this exact name

on:
  push:
    branches:
      - main
      - dev
      - staging
  pull_request:
    branches:
      - main
      - dev
  workflow_dispatch:
```

A working branch (`feat/`, `fix/` and the rest) runs on its pull request, not on its push: both
ran the same commit, in different concurrency groups, so neither cancelled the other (#286,
ADR-0094). Nor does a pull request into `staging`: the promotion pull request takes its required
checks from the `dev` push run on the same commit (#319, ADR-0113). `workflow_dispatch` runs any
branch by hand.

On `staging` and `main` a newer push queues behind the running one instead of cancelling it, and
each deploy hook names its run's commit (`&ref=${GITHUB_SHA}`), so a queued run deploys and smokes
its own (audit 2026-11-14 Y65).

> Working directory tip: set `defaults.run.working-directory` to the literal backend path (e.g., `.` or `./apps/backend`). GitHub Actions forbids `${{ env.* }}` expressions in this field, so edit the string directly when relocating the backend code.

### 3.2 Jobs & Dependencies

[`pipeline-overview.md` § 3.2](./pipeline-overview.md#32-stages-jobs) lists every job and what it waits for. The rules:

- **A deploy names every check in its own `needs`:** lint, the tests, the contract run and the image smoke. None of them
  waits for another, so one that is left out does not hold the deploy back (#392 Q61). `ci-workflow-shape.test.ts` holds
  the list.
- **A deploy job's `if` names its branch and nothing else.** `always()` or `!cancelled()` would deploy past a failed
  check.
- **A required check that waits for other jobs runs `if: always()`** and fails unless they passed. Without it a failed job
  leaves it skipped, which GitHub counts as passed (ADR-0081).
- **A smoke follows its deploy,** and expects the commit that was deployed.

### 3.3 Concurrency

One run per branch at a time. What a newer push does depends on the branch:

- **`staging` and `main`: it waits.** A cancelled run could stop a migration or a deploy half-way.
- **Any other branch: it cancels the older run,** whose result nobody needs.

So `cancel-in-progress` in `backend-ci.yml` is an expression. **Never set it to plain `true`.** The same test holds it (audit
2026-11-14 Y65).

### 3.4 Timeouts

Set `timeout-minutes` on a job, well above its usual time. GitHub's default is six hours. Where a later step or job needs to
know that one step hung, give that step a shorter limit than its job: `staging-check.yml` does.

---

## 4. Node Setup, Install Strategy & Caching

A job that runs the project's npm scripts uses the composite action, which does both steps
below and caches `node_modules` on the lockfile and the exact Node version, running `npm ci` only
on a miss (ADR-0094):

```yaml
- name: Install dependencies
  uses: ./.github/actions/install-deps
```

It needs `actions/checkout` first, since the action lives in the repository. Write the two steps
by hand only where the cache would be wrong: `fork-smoke.yml` installs a freshly bootstrapped
fork, so it keeps its own `npm ci`.

### 4.1 Node.js Setup

The action uses `actions/setup-node`, pinned by commit (§ 6.1), with the version read from `.nvmrc` and npm caching:

```yaml
- name: Use Node.js
  uses: actions/setup-node@<commit> # <version>
  with:
    node-version-file: .nvmrc
    check-latest: true
    cache: npm
```

Locking the version:

- Ensures consistency between local dev and CI,
- Reduces “works-on-my-machine” issues.

`.nvmrc` names the major only (`24`). Without `check-latest: true`, `setup-node` uses whatever
24.x the runner image has cached, which can trail a Node security release by days. With it, every
run resolves the newest 24.x (node-24-runtime D-05).

### 4.2 Dependency Installation

On a cache miss the action runs `npm ci`, never `npm install`:

- `npm ci` is deterministic and optimized for CI.
- Avoid running `npm ci` more than once per job.
- The `setup-node` npm cache holds downloads only; `npm ci` still unpacks and links every
  package, 30-51 s a job, which is why `node_modules` itself is cached.

---

## 5. Services: Postgres & Redis

Jobs that need data stores (`integration`, `contract_local`) define service containers. `integration` also has RabbitMQ, for
the queue tests:

> Special Note for Codex: Reuse these exact service names, versions, and health checks when emitting workflow YAML so CI stays aligned with the environment matrix.

```yaml
services:
  postgres:
    image: postgres:18
    env:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: lakira_ci
    ports:
      - 5432:5432
    options: >-
      --health-cmd="pg_isready -U postgres"
      --health-interval=10s
      --health-timeout=5s
      --health-retries=5

  redis:
    image: redis:7-alpine
    ports:
      - 6379:6379
    options: >-
      --health-cmd="redis-cli ping"
      --health-interval=10s
      --health-timeout=5s
      --health-retries=5
```

Typical environment variables for these jobs:

```yaml
env:
  DATABASE_URL: postgres://postgres:postgres@localhost:5432/lakira_ci
  DB_HOST: localhost
  DB_PORT: 5432
  DB_USER: postgres
  DB_PASSWORD: postgres
  DB_NAME: lakira_ci
  REDIS_URL: redis://localhost:6379
  NODE_ENV: test
  JWT_SECRET: ci-test-value-that-protects-nothing
```

> Special Note for Codex: Jobs that run on GitHub’s hosted Ubuntu runner must talk to services via `localhost:<port>` because Actions forwards service ports to the host network. Only use service hostnames (`postgres`, `redis`) if the job itself runs inside a container. Keep `DATABASE_URL` as the canonical variable and surface `DB_*` envs only when scripts require username/password/database fields explicitly.

> Keep `wait-on` pinned as a dev dependency so the workflow never wastes time pulling it on-demand via `npx`.

---

## 6. Secrets & Security

### 6.1 Secret Storage

Store sensitive values only as GitHub Secrets, for example:

- `STAGING_DATABASE_URL`
- `RENDER_STAGING_DEPLOY_HOOK_URL`
- `STAGING_BASE_URL`
- `STAGING_SMOKE_EMAIL`, `STAGING_SMOKE_PASSWORD` (the smoke account, ADR-0095)

Set one on the step that uses it, never on a job, whose env reaches the install and the build too:

```yaml
- name: Run DB migrations (staging)
  env:
    STAGING_DATABASE_URL: ${{ secrets.STAGING_DATABASE_URL }}
  run: npm run migrate:staging:ci
```

Pin an action by its full commit, with its version in a comment. Dependabot proposes newer ones once a month.
`__tests__/unit/ci-workflow-shape.test.ts` holds both rules, and the list of steps that hold a secret (ADR-0145).

> Special Note for Codex: Before proposing new secrets or env var names, cross-check `docs/reference/environments.md` so the same identifiers exist everywhere (GitHub, Render, docs).

Never:

- Commit real `.env` files,
- Put tokens/passwords directly into YAML, except the test jobs' own, which protect nothing.

### 6.2 GitHub's Own Protections

These are on, as settings of the repository ([`branch-protection.md`](../branch-protection.md#security-settings)). You meet
three of them when you write a workflow:

- **The default token may only read.** Give a workflow that writes its own `permissions`.
- **An action that is not pinned by its full commit is refused,** and the run fails.
- **A push that holds the key of a common service is refused.** Take the key out of the commit, and replace it if it was real.

Dependabot alerts and secret scanning are on too. Dependency review, which checks a pull request's new packages, is optional and
not set up.

---

## 7. Artifacts, Reports & Failure Triage

### 7.1 Uploading Artifacts

Upload key artifacts to simplify debugging:

- Jest reports (optional),
- Schemathesis contract test reports (JUnit XML + HAR),
- Any custom logs if needed.

Example for Schemathesis (local):

```yaml
- name: Upload Schemathesis reports (local)
  uses: actions/upload-artifact@<commit> # <version>
  with:
    name: schemathesis-contract-local
    path: tests/contract/schemathesis/reports/local
```

### 7.2 Failure Triage Flow

When a job fails:

1. **Read the job logs** in GitHub Actions UI:
   - Identify if the failure is in install, migrations, tests, or contract suite.
2. **If contract tests fail**:
   - Read the failing check in the job log — Schemathesis prints the failing case,
     the received vs documented status codes, and a `curl` line that reproduces it.
     `npm run contract:local:gate` runs the same profile and seed locally,
   - For detail, download the `schemathesis-contract-local` artifact and open the JUnit
     XML or the HAR. Note the artifact step has no `if: always()`, so it only uploads on
     green runs — the job log is the reliable source on failure,
   - To see what the run covered, read the `Operations:` line of its header. The count comes from
     the tags and names that `tests/contract/schemathesis/scripts/run-local.js` selects,
   - If every case passed and a warning failed the run, a route refused every request it was sent:
     see [the playbook](../../how-to/ci-cd/daily-pipeline-playbook.md#when-a-warning-fails-the-run),
   - If the seeded routes answer 403 or 404, or the run says `No prepared person left`, check that
     `tmp/contract-seed.json` exists,
   - Decide whether the bug is in:
     - Backend implementation,
     - OpenAPI spec (an undocumented status code is a spec bug, not a test bug).
3. **If DB connectivity fails**:
   - Check Postgres/Redis service logs,
   - Ensure `DATABASE_URL` and `REDIS_URL` match your app’s configuration.
4. **If staging deploy fails**:
   - Inspect Render logs,
   - Check if migrations or app start command failed,
   - Fix the issue, redeploy, and re-run the workflow.

> Special Note for Codex: When summarizing a failed run, always point humans to the relevant artifact path(s) to inspect.

---

## 8. Maintenance

When changing a job, what it waits for, a secret or an artifact:

- Update `docs/reference/ci-pipeline/pipeline-overview.md`, which lists the jobs, what each waits for and why,
- Update `docs/reference/branch-protection.md` when a required check is added, renamed or removed,
- Update this page only when a rule changes, and do not copy the job order, the concurrency block or the timeouts
  back into it.
