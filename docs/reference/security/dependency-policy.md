# Dependency Management Policy

## Purpose

Establish a predictable, portfolio-grade process for evaluating, triaging, and remediating dependency risks across the Lakira backend. This policy aligns local development, CI, and production expectations so auditors can trace exactly how runtime libraries are kept secure.

## Scope

- **Runtime dependencies** (packages shipped with the service: the Docker image, and today's Render deployment).
- **Dev/test tooling** (lint, jest, schemathesis, etc.) — still tracked, but lower priority unless they compromise CI.
- Direct and transitive packages listed in `package.json` / `package-lock.json`.
- Node.js runtime itself (pinned to `24.x` via `.nvmrc`, `.node-version`, `package.json "engines"` and `Dockerfile.dev`, and to one exact release in `Dockerfile`; CI reads `.nvmrc`).

## Roles & Ownership

- **Primary DRI:** Backend maintainer (the code owner in `.github/CODEOWNERS`).
- **Supporting tooling:** GitHub Dependabot alerts + manual `npm audit`.
- All dependency upgrades must land via PR (no `npm audit fix --force` on main).

## Signals & Tooling

1. **Automated alerts**
   - GitHub Dependabot / Advisory alerts (monitored weekly).
   - CI pipelines (lint/typecheck/test/contract) to detect regressions after upgrades.
2. **Manual sweeps**
   - `npm audit --production` before every release tag or staging deploy.
   - Full `npm audit` (including dev deps) once per sprint or when upgrading entrypoints.
3. **Lockfile discipline**
   - Always commit `package-lock.json`.
   - Re-run `npm install --package-lock-only` when editing versions to avoid surprise sub-dep bumps.

## Severity & Response Targets

| Severity (CVSS / GHSA) | Surface            | Action & Target SLA                                                          |
| ---------------------- | ------------------ | ---------------------------------------------------------------------------- |
| Critical / High        | Runtime dependency | Patch or mitigate ≤ 72h. Hotfix PR allowed.                                  |
| Critical / High        | Dev-only tooling   | Patch in next sprint unless exploit impacts CI secrets.                      |
| Moderate               | Runtime            | Bundle with next planned maintenance window; document rationale if deferred. |
| Moderate / Low         | Dev/Test           | Address during dependency housekeeping tasks; track in checklist/todo.       |

When upstream fixes are unavailable, document compensating controls (feature flags, WAF rules) in `docs/internal/audits/security/` and open backlog issues.

## Workflow

1. **Triage**
   - Classify alert as runtime vs dev.
   - Determine exposed assets (auth, data plane, CI secrets).
   - Decide fix type: version bump, replace package, or remove dependency.
2. **Plan**
   - Create/update a TODO or checklist entry referencing the CVE/GHSA.
   - Note required verification (unit, integration, contract, OpenAPI).
3. **Implement**
   - Update `package.json` / lockfile manually; avoid bulk `--force`.
   - Run `npm run lint`, `npm run typecheck`, `npm run test:integration`, and contract suites if the change touches runtime code.
4. **Review**
   - Include risk summary + links to advisories in PR description.
   - Reference this policy and any tickets/checklists.
5. **Verify**
   - CI must pass (`backend-ci`).
   - `npm run docs:openapi:check` ensures spec stays stable after dependency updates that may alter schema generation.

## Runtime vs Dev/Test Triaging Guidelines

- **Runtime-first:** Prioritize packages such as Express, Sequelize, JSON Web Token utilities, Redis/Postgres clients, and any middleware that processes request payloads.
- **Dev/Test:** Tools like Jest, Prettier, ESLint are patched on a scheduled cadence unless the vulnerability leaks secrets or allows code execution during CI runs.
- Document categorization in the relevant checklist/todo.

## Upgrade Cadence

- **Monthly:** Run `npm audit --production` and capture findings.
- **Quarterly:** Refresh major dev-tooling train (Jest, ESLint) in a dedicated PR with release notes, following the doc kit pattern (plan/checklist/decisions).
- **Ad hoc:** Immediately when GitHub reports Critical/High runtime issues.

## GitHub Actions And The Contract Job's Python Packages

Both are pinned to exact content
([ADR-0145](../../explanation/decisions/adr-0145-a-secret-reaches-one-step-and-an-action-is-pinned.md)).

- **GitHub Actions** are pinned by commit. Dependabot opens one pull request a month with the newer versions, for
  releases at least a week old. Read each action's release notes before merging, above all for a new major version: the
  deploy jobs use the same actions, and they run only on `staging` and `main`.
- **Python packages** are pinned with hashes in `tests/contract/schemathesis/requirements.txt`, which is generated. To
  change one, edit `requirements.in` beside it and run this from the repository root with
  [uv](https://docs.astral.sh/uv/), then `npm run contract:local:gate`:

  ```bash
  uv pip compile tests/contract/schemathesis/requirements.in --generate-hashes --universal --python-version 3.11 -o tests/contract/schemathesis/requirements.txt
  ```

  It keeps every version it can, so a fix in a package that only comes along with another needs a line in
  `requirements.in` too, as `pytest` has. Add `--upgrade --exclude-newer <a week ago, as YYYY-MM-DD>` to renew them all.

## The Production Image

`Dockerfile` starts from one exact Node release, by digest
([ADR-0147](../../explanation/decisions/adr-0147-the-production-image-is-pinned-and-holds-no-package-manager.md)).

- **Dependabot** looks once a week for a newer Node 24 release at least a week old, and never proposes a new major
  version. Merge its pull request when the `Build and smoke the production image` check passes.
- **A serious flaw in Node does not wait a week.** Change the tag and the digest on all three `FROM` lines by hand. This
  prints the digest:

  ```bash
  docker pull node:<version>-alpine && docker image inspect node:<version>-alpine --format '{{index .RepoDigests 0}}'
  ```

- **Alpine's own packages** are updated by every build that starts without a cache, as CI's does.

## Change Control Expectations

- Never run `npm audit fix --force` on main or release branches.
- Keep `scarfSettings` off in `package.json`. `@scarf/scarf`, which comes with `swagger-ui-express`, otherwise reports each
  install to a third party (#510).
- Name the packages to move. A plain `npm audit fix` moves others too, and downgrades some.
- Take only releases at least a week old: `npm update --before=<YYYY-MM-DD> <package>`. A hijacked release is
  usually found within days. A Critical or High fix for a runtime dependency does not wait.
- Each upgrade PR:
  - references advisories or changelog,
  - links to affected docs/checklists,
  - states test evidence.
- A forced downgrade or a patch fork is a decision for an ADR. A finding it leaves open is an exception, recorded as
  [`security-exceptions-policy.md`](./security-exceptions-policy.md) says.

## Transitive Overrides

Some advisories live in a transitive package whose parent pins an outdated version and has no
newer release. `npm audit fix` cannot resolve these, and `npm audit fix --force` "fixes" them by
proposing a **downgrade of the top-level package** — which is destructive (see the warning under
Exceptions).

For these, use an `overrides` block in `package.json` to pin the vulnerable leaf to its patched
version, leaving the parent's version untouched.

Rules for adding an override:

1. **Same major only.** A patch or minor bump within the major the parent already depends on.
   Crossing a major is not an override decision — it is a dependency upgrade, with its own testing.
2. **Verify the consuming code path.** Confirm what the parent actually uses the package for, and
   whether our code reaches it. Record the finding in the PR.
3. **Never pin below the latest safe version.** An exact pin that is lower than what another
   dependency already resolves will _downgrade_ that dependency and can introduce new advisories.
   Check the full advisory range, not just the one you are fixing.
4. **Re-run the full suite.** Overrides force a version past a declared constraint, so
   `npm test` plus `npm run contract:local:gate` are required evidence.
5. **Prefer removal.** If the parent is itself unnecessary, drop it instead of overriding it.

## Exceptions

- When upstream fixes are not available:
  - Accept it for at most 90 days, in [`accepted-findings.json`](./accepted-findings.json), once it is approved as
    [`security-exceptions-policy.md`](./security-exceptions-policy.md) asks. The gate reads that list, and blocks a High that is not
    on it.
  - Monitor advisory weekly; create a calendar reminder.
  - Prefer defense-in-depth mitigations (rate limiting, schema validation, feature flags).

## References

- Node 24 pinning: `.nvmrc`, `.node-version`, `package.json "engines"`, `Dockerfile`, `Dockerfile.dev`.
- CI enforcement: `.github/workflows/backend-ci.yml`.
- Security audit artifacts: `docs/internal/audits/security/`.

---

## Superseded Snapshot (2026-01-19)

> Superseded by the 2026-08-23 snapshot below. Retained as a record of what was true then.

### Runtime Findings (Resolved 2026-01-19)

| Package / Path                                               | Version (before) | Severity | Surface                                        | Advisory                                                                 | Status                                                                                                                                                                                 |
| ------------------------------------------------------------ | ---------------- | -------- | ---------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `qs` via `express` / `body-parser`                           | 6.13.0           | High     | **Runtime** (request parsing)                  | [GHSA-6rw7-vpxm-498p](https://github.com/advisories/GHSA-6rw7-vpxm-498p) | **Resolved 2026-01-19:** upgraded `express` → `4.22.1`, added explicit `body-parser` `^1.20.4`, bumped `express-openapi-validator` → `5.6.1`, verified `npm audit --production` clean. |
| `tar` via `@mapbox/node-pre-gyp` (transitive under `bcrypt`) | 6.1.15           | High     | **Runtime install hook** (native module fetch) | [GHSA-8qq5-rm4j-mr97](https://github.com/advisories/GHSA-8qq5-rm4j-mr97) | **Resolved 2026-01-19:** upgraded `bcrypt` → `6.0.0` (drops `@mapbox/node-pre-gyp`), verified tests + audit clean.                                                                     |

- Snapshot derived from `npm audit --production` executed on **2026-01-19** after applying the fixes above.
- Evidence: `npm run lint`, `npm run typecheck`, and `npm audit --production` all pass on the upgraded dependencies.

### Dev/Test Findings (Open 2026-01-19)

| Package / Path                        | Version | Severity | Surface                                         | Advisory                                                                 | Status / Plan                                                                                                                                                                |
| ------------------------------------- | ------- | -------- | ----------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `diff` via `ts-node` (Jest CLI chain) | 4.0.2   | High     | **Dev-only** (ts-node used for tooling/scripts) | [GHSA-73rr-hh4g-fpgx](https://github.com/advisories/GHSA-73rr-hh4g-fpgx) | Await upstream `ts-node` release that bumps to `diff>=5`. Audit fix would downgrade to `ts-node@1.x` (breaking). Monitor npm advisories weekly and upgrade once patch lands. |

- These dev-only alerts do **not** ship to production builds, but we keep them documented with owners so we can react once upstream fixes exist.
- Junior devs should reference this table before running `npm audit`; do **not** run `npm audit fix --force` (per policy) because it would downgrade or break the toolchain.

## Current Audit Snapshot (2027-01-02)

Full `npm audit`: **25 moderate, 0 high/critical**. Before #589 and #580 it was 1 high and 26 moderate.
`npm audit --omit=dev`: **5 moderate, 0 high/critical** — the value the CI gate evaluates. It was 2 on 2026-12-26: the other
three are `glob` and the two Sentry packages that bring it in. All five are accepted, below.

### What changed

Both changes stay inside the majors already in use, take no release less than a week old, and leave `package.json` as it was.

| Package                                  | From → to         | Reached through                                                  | Surface | Severity |
| ---------------------------------------- | ----------------- | ---------------------------------------------------------------- | ------- | -------- |
| `js-yaml` (#589)                         | 4.3.2 → 4.3.3     | ESLint (`@eslint/eslintrc`), commitlint (`cosmiconfig`)          | Dev     | high     |
| `js-yaml` (#589)                         | 3.15.2 → 3.15.3   | Jest's coverage (`@istanbuljs/load-nyc-config`)                  | Dev     | high     |
| `minimatch` (#580)                       | 11.0.16 → 11.0.26 | `@sentry/node` (`@sentry/bundler-plugins`), `@typescript-eslint` | Runtime | moderate |
| `@isaacs/nonrecursive-glob-match` (#580) | 1.1.7 → 1.1.13    | `minimatch`                                                      | Runtime | moderate |

- **`js-yaml`**, [GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j): a YAML file of about 1 MB can crash the
  process that reads it. The API does not ship it, and the three tools have no YAML settings file here to read.
- **`minimatch`**, [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr) and
  [GHSA-69rp-mmxg-f33g](https://github.com/advisories/GHSA-69rp-mmxg-f33g): a pattern or a list of names can use up time or
  memory. The production image holds it, and the app never loads it.

### Accepted, with an end date

[`accepted-findings.json`](./accepted-findings.json) has who approved each, when to look again and when it ends. This is why.

**`glob`, through `@sentry/node`:**

| Field                | Value                                                                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Findings             | [GHSA-ph72-6qx5-m2gq](https://github.com/advisories/GHSA-ph72-6qx5-m2gq), medium, and [GHSA-w4g8-mp59-hhc3](https://github.com/advisories/GHSA-w4g8-mp59-hhc3), low                |
| Why                  | They are fixed in `glob` 15.0.14, and no Sentry release takes it: 11.30.0, the newest, asks for `^14.0.6`. An override would cross a major, against rule 1 above                   |
| Compensating control | The app never loads it. On 2027-01-02, in the production image, `dist/server.js`, `dist/worker.js` and `@sentry/node` loaded no file of `glob`, `minimatch` or the bundler plugins |
| Upstream             | getsentry/sentry-javascript has a pull request open for the fixed `glob`, number 28050 (#593)                                                                                      |

Importing one of Sentry's bundler plugins, such as `@sentry/node/rollup`, would end the compensating control.

**`uuid`, through `sequelize`:**

| Field                | Value                                                                                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Findings             | [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq), medium                                                                                             |
| Why                  | It is fixed in `uuid` 11.1.1, and `sequelize` 6.37.8, the newest stable one, asks for `^8.3.2`. An override would cross three majors, and npm's "fix" downgrades `sequelize` |
| Compensating control | The hole is in `v3`, `v5` and `v6`, when they are given a buffer. `sequelize` calls `v1` and `v4` only, and the app does not use the package                                 |

It was accepted on 2026-09-29 without an end date (`npm-audit-findings` D-04), and again with one in #586.

### What remains

| Root                                    | Severity | Why it stays                                                                          |
| --------------------------------------- | -------- | ------------------------------------------------------------------------------------- |
| `uuid` via `sequelize`                  | moderate | accepted until 2027-04-02, above                                                      |
| `glob` via `@sentry/node`               | moderate | accepted until 2027-04-02, above                                                      |
| `glob`, `minimatch` via `jest`          | moderate | dev only, 16 packages of Jest's; 30.5.2 is the newest, and npm's "fix" is a downgrade |
| `glob`, `minimatch` via `sequelize-cli` | moderate | dev only; 6.6.5 is the newest, and pins `js-beautify` 1.15.4                          |

For `jest` and `sequelize-cli`, the fixes are in majors they do not accept yet, so an override would break rule 1 above.

`npm audit` does not read the contract tests' Python packages. Dependabot does. Its one
alert there, a Medium in `pytest`, is fixed by 9.2.0, which came with Schemathesis 4.5.4 (#590).

## Superseded Snapshot (2026-12-26)

> Superseded by the 2027-01-02 snapshot above. Retained as a record of what was true then.

Full `npm audit`: **23 moderate, 0 high/critical**, since #504 on 2026-12-27. #307 had taken it from 36 (1 critical,
4 high and 31 moderate) to 24.
`npm audit --omit=dev`: **2 moderate, 0 high/critical**, down from 6 — the value the CI gate evaluates.

### What changed

#504 removed `nodemon` and the 19 development packages only it pulled in
([ADR-0151](../../explanation/decisions/adr-0151-the-dev-server-has-one-file-watcher.md)). The rest is #307, inside the
majors already in use and with no release less than a week old:

| Package                                    | From → to        | Reached through                                     | Surface | Worst severity |
| ------------------------------------------ | ---------------- | --------------------------------------------------- | ------- | -------------- |
| `cross-spawn`                              | 7.0.6 → 7.1.2    | ESLint, Jest, `dotenv-cli`, `sequelize-cli`         | Dev     | critical       |
| `axios`                                    | 1.20.0 → 1.22.0  | `wait-on`                                           | Dev     | high           |
| `follow-redirects`                         | 1.16.1 → 1.16.3  | `wait-on` → `axios`                                 | Dev     | high           |
| `joi`                                      | 18.2.9 → 18.3.2  | `wait-on`                                           | Dev     | high           |
| `es-toolkit`                               | 1.52.0 → 1.54.0  | `@commitlint/cli`                                   | Dev     | high           |
| `qs`                                       | 6.16.0 → 6.16.3  | `express`, `body-parser`                            | Runtime | moderate       |
| `semver`                                   | 7.7.4 → 7.8.6    | `sequelize`, `jsonwebtoken`                         | Runtime | moderate       |
| `@sentry/node`, for `glob` and `minimatch` | 11.8.0 → 11.28.0 | direct; its `@sentry/bundler-plugins` pulls them in | Runtime | moderate       |
| `@typescript-eslint/*`, for `minimatch`    | 8.56.0 → 8.76.0  | direct                                              | Dev     | moderate       |

None could be used against the running API. The `cross-spawn` advisories are about Windows. `express` and
`body-parser` only parse query strings, and the `qs` advisory is in writing them. `sequelize` and `jsonwebtoken`
give `semver` fixed ranges and version numbers, never request data. The app never loads Sentry's bundler
plugins.

`@sentry/node` 11.9 added a data category, `mcp`, which is named and off
([ADR-0071](../../explanation/decisions/adr-0071-sentry-11-collects-nothing-on-its-own.md)).

### What remains

| Root                                    | Severity | Why it stays                                                                          |
| --------------------------------------- | -------- | ------------------------------------------------------------------------------------- |
| `uuid` via `sequelize`                  | moderate | accepted, `npm-audit-findings` D-04; fixed only by a `sequelize` major (a downgrade)  |
| `glob`, `minimatch` via `jest`          | moderate | dev only, 16 packages of Jest's; 30.5.2 is the newest, and npm's "fix" is a downgrade |
| `glob`, `minimatch` via `sequelize-cli` | moderate | dev only; 6.6.5 is the newest, and pins `js-beautify` 1.15.4                          |

The fixes for `glob` and `minimatch` are in majors those tools do not accept yet, so an override would break
rule 1 above.

## Superseded Snapshot (2026-10-25)

> Superseded by the 2026-12-26 snapshot above. Retained as a record of what was true then.

Full `npm audit`: **2 moderate, 0 high/critical**: `uuid` via `sequelize`, accepted
(`npm-audit-findings` D-04).
`npm audit --omit=dev`: **the same 2 moderate** — the value the CI gate evaluates.

### What changed

- #218 removed `ts-node` and the twelve dev-only packages only it pulled in.
- #221 moved `zod` to 4.6.7 and `@asteasolutions/zod-to-openapi` to 9.1.0, for a High no 3.x
  release fixes, and `body-parser` to 1.20.9 in the lockfile, for a second High; both are
  production dependencies, and both Highs stopped the gate (ADR-0083, register row B-92).
- `follow-redirects` 1.16.0 to 1.16.1 in the lockfile, reached through `wait-on` → `axios`, does
  not ship (`npm-audit-findings` D-10, register row B-91). It cleared the last high.
- `braces` 3.0.3 under `nodemon` and `sprintf-js` 1.0.3 under `js-yaml` 3 are still installed and
  are no longer reported: the advisory data changed, not the tree (register row B-25, closed).
- `fast-uri` 3.1.8 to 3.1.9 in the lockfile, reached through `@commitlint/cli` → `ajv`, does not
  ship (`npm-audit-findings` D-11, register row B-93). It cleared two moderates and two lows that
  appeared on 2026-10-24.

### What remains

| Root                   | Severity | Why it stays                                                                         |
| ---------------------- | -------- | ------------------------------------------------------------------------------------ |
| `uuid` via `sequelize` | moderate | accepted, `npm-audit-findings` D-04; fixed only by a `sequelize` major (a downgrade) |

## Superseded Snapshot (2026-10-18)

Full `npm audit`: **25 findings: 0 critical, 3 high, 22 moderate**, all in development tooling.
`npm audit --omit=dev`: **2 moderate, 0 high/critical** — the value the CI gate evaluates.

### What changed

Advisories published after 2026-09-29 took the tree to 45 findings (1 critical, 35 high,
9 moderate), with no lockfile change. `npm audit fix`, without `--force`, moved seven roots inside
their declared ranges; `package.json` did not change.

| Package           | From   | To     | Reached through    | Ships |
| ----------------- | ------ | ------ | ------------------ | ----- |
| `handlebars`      | 4.7.9  | 4.7.10 | `ts-jest`          | no    |
| `lint-staged`     | 16.2.7 | 16.4.0 | direct             | no    |
| `axios`           | 1.19.0 | 1.20.0 | `wait-on`          | no    |
| `fast-uri`        | 3.1.6  | 3.1.8  | commitlint → `ajv` | no    |
| `brace-expansion` | 2.1.4  | 2.1.7  | `minimatch@9`      | no    |
| `nodemon`         | 3.1.11 | 3.1.14 | direct             | no    |
| `moment`          | 2.30.1 | 2.31.0 | `sequelize`        | yes   |

That left 39 findings (0 critical, 31 high, 8 moderate). Then Jest 30, a major of its own
(ADR-0065): `jest` 29.7.0 to 30.5.2 and `@types/jest` to 30.0.0, which brought the count to 26
and cleared every high but `braces` and its parents. One shipped package moved with it:
`cjs-module-lexer`, under `@sentry/node`, 2.2.0 to 2.3.0.

Last, `jest-junit` 16.0.0 to 17.0.0 (ADR-0066), whose own `uuid` moved from 8 to 14: 25 findings.

### What remains

| Root                         | Severity | Why it stays                                                                                                                      |
| ---------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `braces` via `nodemon`       | high     | no fix: npm offers `nodemon@1.14.10`, a downgrade. Waits for an upstream release                                                  |
| `sprintf-js` via `js-yaml` 3 | moderate | reached through `babel-plugin-istanbul` 8 and `@istanbuljs/load-nyc-config`, which Jest 30 still uses; npm offers only downgrades |
| `uuid` via `sequelize`       | moderate | accepted, `npm-audit-findings` D-04; one of the two production findings, with `sequelize` itself                                  |

Full record: `docs/internal/initiatives/npm-audit-findings/` D-06, ADR-0065 for Jest 30 and
ADR-0066 for `jest-junit` 17.

## Superseded Snapshot (2026-09-29)

> Superseded by the 2026-10-18 snapshot above. Retained as a record of what was true then.

Full `npm audit`: **3 moderate, 0 critical, 0 high, 0 low**.
`npm audit --omit=dev`: **2 moderate, 0 high/critical** — the value the CI gate evaluates.

### What changed

Between 2026-08-31 and 2026-09-25, newly published advisories took the tree to 13 findings
(4 high, 8 moderate, 1 low) with no lockfile change. The four highs had one cause: the `js-yaml`
override pinned exactly `3.15.1`, one patch below the fix, so `npm audit fix` could not move it. It
also forced `@eslint/eslintrc` and `cosmiconfig`, which declare `js-yaml ^4`, down a major. The
`brace-expansion` override did the same to `minimatch@3` (`^1.1.7`), in the other direction.

Both were removed; each consumer now resolves its own range to a patched release. Then
`npm audit fix` applied the within-range bumps (production: `express` 4.22.3, `body-parser` 1.20.8,
`qs` 6.16.0, `morgan` 1.12.1).

| Dropped override        | Consumer                        | Its range | Resolves to |
| ----------------------- | ------------------------------- | --------- | ----------- |
| `js-yaml` 3.15.1        | `@eslint/eslintrc`              | `^4.1.1`  | 4.3.2       |
|                         | `cosmiconfig`                   | `^4.1.0`  | 4.3.2       |
|                         | `@istanbuljs/load-nyc-config`   | `^3.13.1` | 3.15.2      |
| `brace-expansion` 2.1.4 | `minimatch@3` (eslint, jest, …) | `^1.1.7`  | 1.1.21      |
|                         | `minimatch@9`                   | `^2.0.2`  | 2.1.4       |

**`overrides` is now one entry**, `esbuild` 0.28.2. It crosses `tsx`'s `~0.27.0`, a breaking range
in 0.x, and is kept as a recorded exception to rule 1 because removing it re-opens a low. Revisit:
`docs/internal/todos/2026-09-29-todo-esbuild-override-crosses-tsx-range.md`.

> **Update (#262, 2026-11-16):** `overrides` is now empty. `tsx` 4.23.15 declares
> `esbuild ~0.28.0` and resolves 0.28.2 on its own, so the exception to rule 1 is retired and
> `npm audit` reports no `esbuild` finding.

The remaining three findings are the `uuid` < 11.1.1 root, unchanged and still deliberately not
overridden; the reasoning is under the 2026-08-31 snapshot below. Full record:
`docs/internal/initiatives/npm-audit-findings/`.

## Superseded Snapshot (2026-08-31)

> Superseded by the 2026-09-29 snapshot above. Retained as a record of what was true then.

Full `npm audit`: **3 moderate, 0 critical, 0 high, 0 low**.
`npm audit --production`: **2 moderate, 0 high/critical** — the value the CI gate evaluates,
unchanged.

### What changed

`newman` was retired (see `docs/internal/todos/2026-08-31-todo-retire-newman.md`). Its collections
were migrated into the Jest integration suite and Schemathesis, and the devDependency was removed.
That deleted **six of the nine** then-open findings outright — `newman`, `postman-collection`,
`postman-request`, `postman-runtime`, `postman-sandbox`, `serialised-error` were reachable through
no other path.

It also made **eight of the eleven** `overrides` redundant. Three existed only to patch newman's
own subtree (`node-forge`, `ip-address`, `jose`) and are gone with it. The other five were shared
with non-newman consumers, and each of those consumers resolves the same patched version on its
own once newman is not holding the tree down:

| Dropped override | Other consumer                          | Its range             | Resolves to |
| ---------------- | --------------------------------------- | --------------------- | ----------- |
| `handlebars`     | `ts-jest`                               | `^4.7.8`              | 4.7.9       |
| `lodash`         | `sequelize`, `sequelize-cli`, `wait-on` | `^4.17.x`             | 4.18.1      |
| `underscore`     | `pg-hstore`                             | `^1.13.1`             | 1.13.8      |
| `flatted`        | `eslint` → `flat-cache`                 | `^3.2.9`              | 3.4.4       |
| `qs`             | `express`, `body-parser`, `superagent`  | `~6.15.1` / `^6.14.1` | 6.15.3      |

Verified empirically, not inferred: the overrides were removed, the tree reinstalled, and
`npm audit` re-run. No finding returned. **`overrides` is now three entries** — `js-yaml`,
`brace-expansion`, `esbuild` — none of which ever had a newman path.

Note `flatted` was previously recorded as newman-exclusive. It is not; `eslint` reaches it via
`file-entry-cache` → `flat-cache`. It is droppable anyway, but for the reason above.

### Remaining 3 (all moderate)

Every remaining finding has a single root: **`uuid` < 11.1.1** (missing buffer bounds check in
`v3`/`v5`/`v6` when `buf` is provided). It surfaces as `uuid`, `sequelize`, and `jest-junit`.

**Deliberately not overridden.** The fix requires `uuid@>=11.1.1`, but `sequelize@6` — a
**production** dependency — resolves `uuid@8.3.2`. Forcing 8 → 11 crosses three majors on the ORM
to fix a bounds check in code paths we do not call (`src/` imports `uuid` nowhere; Sequelize uses
only `uuid.v1`/`uuid.v4`). Per rule 1 under Transitive Overrides this is a dependency upgrade
decision, not an override. Revisit when Sequelize bumps its own constraint.

### Superseded snapshot (2026-08-23)

The prior snapshot recorded **9 moderate** after an override sweep took the tree from 25 findings
(1 critical, 12 high, 11 moderate, 1 low). That sweep pinned eleven transitive leaves to clear a
critical in `handlebars` and eleven highs, all rooted in the newman chain. Retiring newman removed
the cause rather than the symptom, so all but three of those pins are gone. The full rationale
per package is preserved in `docs/internal/todos/2026-08-23-todo-newman-vulnerability-chain.md`.
