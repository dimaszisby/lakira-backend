# ADR-0094 — CI runs the unit suite on workers, from a cached install, once per commit

- **Status:** Accepted
- **Date:** 2026-11-11
- **Related:** issue #286; updates [ADR-0081](./adr-0081-ci-runs-the-suites-in-parallel-behind-a-gate.md)'s
  reasoning on `--runInBand`, and keeps its rule that the test jobs wait for `Security Delta Checks`
- **Origin:** the CI audit of 2026-11-11; the trigger choice is the owner's, on 2026-11-11
- **Amended:** 2026-11-12, by the follow-up pull request for #286. The workflows this record
  describes reached `dev` there, not in #287. The estimate under Consequences was replaced with
  the measured CI timings; the decision is unchanged.
- **Extended:** 2026-12-12, by [ADR-0113](./adr-0113-a-dev-commit-is-tested-once-on-its-push.md)
  (#319): a commit on `dev` is no longer tested again on the promotion pull request.
- **Amended:** 2026-12-15, by #372. The unit suite still runs on `--maxWorkers=75%`, but no
  worker type-checks any more: `tsconfig.json` sets `isolatedModules`, and ts-jest transpiles
  each file through `tsconfig.jest.json`, which emits CommonJS. Each worker had built a
  TypeScript program of about 1.4 GB, and a 6 GB Docker VM killed them; transpiled, the largest
  worker heap was 556 MB, and the suite took 68 s on the host instead of 110 s. A type error in
  a test now fails `Lint & Typecheck`, not `Unit Tests`, so that check must stay required.
  `test:unit` and `test:unit:coverage` set `JEST_WORKER_IDLE_MEMORY_LIMIT=1GB`, which restarts a
  worker that grows past it. Two things to recheck on upgrade: ts-jest 29 reaches CommonJS
  through a transpile path its source marks deprecated, and TypeScript 6 deprecates
  `moduleResolution: Node10`, which `tsconfig.jest.json` sets.
- **Amended:** 2026-12-25, by #426. The number of workers follows memory as well as CPUs: three
  quarters of the CPUs, or one worker for each GB, when that is less (`scripts/jest-workers.mjs`).
  The unit scripts no longer pass `--maxWorkers=75%`, which would win over it. CI keeps its three.
  Measured in a Linux container of 4 GB with Node told it had 16 CPUs: 12 workers, 10 of them
  killed and 11 of 222 files failed, against 3 workers and every file passed. With 4 CPUs and
  1 GB: 3 workers, 8 kills and 7 files failed, against 1 worker and every file passed.
  A GB is what `JEST_WORKER_IDLE_MEMORY_LIMIT` lets a worker hold between files; the largest
  process in those runs took 0.65 GB. That limit still acts only between files, and stays so: Jest
  cannot restart a worker in the middle of one.

---

## Context

Merging into `dev` waited about 6 minutes for the required checks. The critical path was the
security gate, then the unit job (runs 42771224133, 42771233517, 42768400449):

```
Security Delta Checks 51-67 s (npm ci 51 s, its checks 6 s)
  -> Unit Tests 164-278 s (npm ci 51 s, the tests 216 s) -> gate 3 s
```

- **The unit suite ran on one CPU** (`--runInBand`) on a runner with four. ADR-0081 set workers
  aside when each suite took under three minutes; the unit job had grown to 4.6.
- **One file was most of it:** `feature-boundaries.lint.test.ts`, 114 s, because it starts ESLint
  for each case. With workers, a suite cannot finish before its slowest file.
- **`npm ci` took 30-51 s in every job.** `setup-node` caches npm's downloads, not `node_modules`.
- **Every workflow ran twice for a working branch,** on its push and on its pull request. Both
  tested the same commit, and they sat in different concurrency groups, so neither cancelled the
  other.

## Decision

- **The unit suite runs on workers:** `--maxWorkers=75%` in `test:unit` and `test:unit:coverage`
  (since #426, a count that follows memory too), which is three on CI's four CPUs. Locally, with
  coverage, it took 93 s against 262 s, with every test passing and the thresholds met. Integration
  and e2e keep `--runInBand`, since they share one database.
- **The ESLint boundary cases are in four files** of about 25-31 s each, which the workers share.
  Their helpers are in `__tests__/helpers/eslint-boundary-cases.ts`. All 75 tests remain.
- **`node_modules` is cached** by the composite action `.github/actions/install-deps`, keyed on the
  runner's OS, the exact Node version and `package-lock.json`. `npm ci` runs only on a miss.
  - Every `backend-ci.yml` job and `commit-lint.yml` use it.
  - `fork-smoke.yml` keeps its own `npm ci`: it installs a freshly bootstrapped fork.
  - The one install script, `prepare: husky`, writes git hooks that CI does not use.
- **A working branch runs on its pull request only.** `backend-ci.yml`, `fork-smoke.yml`,
  `image-smoke.yml` and `backend-prd-drift-warning.yml` run on `pull_request`, on a push to `dev`,
  `staging` or `main`, and by hand through `workflow_dispatch`.
- **ADR-0081's security-gate rule stays.** With the cache, the gate job's install shrinks, so its
  wait costs little.

## Options considered

- **Shard Jest across a job matrix:** more jobs and a coverage merge, for a suite that fits one
  runner once it uses its CPUs.
- **Let the tests start before the security gate:** ADR-0081 set it aside; the cache removes most
  of the wait it would save.
- **Keep the push runs on working branches** for an early signal before a pull request: in this
  repository's flow the pull request opens seconds after the push.
- **Cancel the push run when a pull request exists** by sharing a concurrency group: a run is still
  started, then killed.

## Consequences

- **Workers bought about 8 s on CI, not the local 169 s.** The unit test step took 143 s before
  (the `dev` push run 42984965496) and 135 s with workers (PR run 43166796092), against 262 s and
  93 s locally on 12 workers. CI has four CPUs, and the ESLint boundary files start ESLint
  processes that most likely compete with the workers for them; that is not measured. The
  decision stands, since it costs nothing, but it is not where the time comes from.
- **The cache is the remaining gain:** the install took 34-51 s in every job of both runs. The
  pull request that finishes #286 records its runs' timings on a cache miss and on a hit. This
  record first estimated about 2.5-3 minutes for the required checks; that estimate assumed the
  local speed-up and is withdrawn.
- Once the unit job shrinks, Integration Tests (193 s in run 43166796092) is close behind it on
  the critical path, and holds it whenever it is the slower of the two.
- A branch pushed without a pull request gets no CI until one opens, or until someone runs the
  workflow by hand.
- A cached `node_modules` is restored only for the same lockfile and Node version. A dependency
  change, or a new Node patch picked up by `check-latest`, is a miss and runs `npm ci`.
