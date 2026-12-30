# Run the test suites

**Status:** Active
**Last updated:** 2026-12-27

How to run the Lakira backend tests locally. What each layer covers, and where its tests live, is in
the [testing strategy](../../explanation/testing-strategy.md#5-what-each-layer-covers).

## Before you run anything

`npm test` reads `.env.test`, which is gitignored and absent on a fresh clone:

```bash
cp .env.test.example .env.test
```

`scripts/bootstrap-fork.sh` creates it for you; a plain clone does not.

The unit suite also needs `jq` on the machine. Without it the tests of `protect-files-hook.test.ts` and
`claude-hooks-input.test.ts` fail, since those hooks read their input with `jq`.

## Running them

```bash
docker compose up -d --wait db redis rabbitmq   # integration tests need these
npm run db:migrate:test                  # once, and after every new migration; npm test does not migrate
npm test                                 # unit, then integration — never combine the projects
npm run test:unit
npm run test:integration
npm run test:unit:coverage               # fails below the unit coverage thresholds
npm run test:integration:coverage        # fails below the integration coverage thresholds
```

**The suites that need Redis are skipped** unless you ask for them, as CI does:

```bash
ENABLE_REDIS_INTEGRATION=true npm run test:integration
```

**Running one file or one test.** A bare path after `--` does **not** filter; pass it explicitly:

```bash
npm run test:integration -- --runTestsByPath __tests__/integration/api/auth.test.ts
npm run test:unit -- --runTestsByPath __tests__/unit/config/app-name.test.ts -t "strips a trailing"
```

**The unit suite runs on several workers:** three quarters of your CPUs, or one for each GB of memory
when that is less, so it slows down on a machine that is short of memory. To choose the number yourself:

```bash
npm run test:unit -- --maxWorkers=2
```

The app's job worker may keep running during the tests: the integration suite takes an app name of its
own, `<app>-test`, so its queues are not the ones that worker reads (`jest.setup.integration-env.ts`).
Two integration runs at once still clash, on the queues and on the test database. Full command
list: `docs/reference/commands.md`.

## Contract tests

They are not part of `npm test`. With the services above running, this does what CI does:

```bash
npm run contract:local:gate
```

They need Schemathesis, a Python tool installed once: [Contract tests](../../reference/commands.md#contract-tests).
To run the steps one by one, follow the
[daily pipeline playbook](../ci-cd/daily-pipeline-playbook.md#7-contract-tests--schemathesis-quickstart).

## Update Rules

- Keep commands aligned with `package.json` scripts and CI workflow behavior.
- Prefer updating existing canonical docs over adding new overlapping docs.
- When a layer’s command, gate, or ownership changes, update `docs/explanation/testing-strategy.md` in the same PR.

## LLM Context Guidance

For test-task prompts, include only:

- `docs/explanation/testing-strategy.md`
- `.claude/rules/testing.md`, the conventions a test here follows
