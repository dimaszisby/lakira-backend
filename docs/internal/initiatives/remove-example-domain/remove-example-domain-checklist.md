# Remove the example app from a fork with one command — Checklist

## Phase 0 — The script and the app

- [x] `scripts/remove-example-domain.mjs` — the list of files, the comment pairs, the refusals, the drop migration, the API description
- [x] The example's lines are marked in the app, scripts and settings files, `src/app.ts` to `eslint.config.mjs`

## Phase 1 — The base's tests

- [x] Tests that borrowed the example use the base: the queue tests an email queue, the request tests `/organizations`
- [x] Tests of the example in a shared file are marked
- [x] `__tests__/unit/architecture.test.ts` names the seven imports of another feature's models, where it counted them

## Phase 2 — Keeping it true

- [x] `__tests__/unit/remove-example-domain.test.ts` — broken pairs, missing files, a base file that imports the example, the refusals
- [x] `.github/workflows/fork-smoke.yml` — the job `Fork without the example domain`

## Phase 3 — The documents

- [x] ADR-0156, its row in the registry, and the status note on ADR-0128
- [x] `docs/tutorials/fork-and-rebrand.md` steps 4 and 5, `docs/reference/ci-pipeline/pipeline-overview.md`,
      `.claude/rules/testing.md`, `SAAS-BASE-CHECKLIST.md`

## Discovered

- [x] Found: `/admin/_ping` was described between two routes of the example, and left with them → in scope, Phase 0
- [x] Found: helpers of the base that only the example calls → they stay (D-06)
- [x] Found: a fork that copied the drop migration by hand would get a second one, which fails → in scope, the command skips it

## Acceptance

- [x] AC-1 — a renamed copy, the command, then every gate, the contract check, the production image and the deploy smoke test
- [x] AC-2 — a search of the fork for the example's names; the same tables on an empty database and on one that held 756 metrics
- [x] AC-3 — the job `Fork without the example domain`
- [x] AC-4 — `__tests__/unit/remove-example-domain.test.ts` › a project it must not touch
- [x] AC-5 — `docs:openapi:check` with no difference; the code behind each test that switched was broken, and the test failed
- [x] AC-6 — `docs/tutorials/fork-and-rebrand.md` step 4

## Gates

Run on Lakira and on the fork; the results are in the pull request.

- [x] typecheck
- [x] lint
- [x] format
- [x] tests
- [x] build
- [x] OpenAPI
- [x] image smoke
