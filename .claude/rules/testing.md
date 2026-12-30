---
paths:
  - "__tests__/**"
  - "jest.config.*"
  - "jest.setup*"
---

# Testing Conventions

## Jest Projects

Three separate projects in `jest.config.mjs`:

- **unit** (`__tests__/unit/**/*.test.ts`) — no DB, lightweight setup via `jest.setup.unit.ts`
- **integration** (`__tests__/integration/**/*.test.ts`) — full DB, setup via `jest.setup.ts`, under an app name of its own (`jest.setup.integration-env.ts`)
- **e2e** (`__tests__/e2e/**/*.test.ts`) — end-to-end

Run a single test: `npx jest --runInBand --selectProjects unit -- path/to/test`

`ts-jest` transpiles each file on its own, because `tsconfig.json` sets `isolatedModules`. It
compiles with `tsconfig.jest.json`, which is `tsconfig.json` emitting CommonJS, since Jest runs
without ESM support. A test with a type error still runs: `npm run typecheck`, which covers
`__tests__/`, is what fails on it. Type-checking in every worker cost each about 1.4 GB, and a 6 GB
Docker VM killed them (#372). `npm run test:unit` also sets `JEST_WORKER_IDLE_MEMORY_LIMIT=1GB`:
a worker whose heap passes it after a test file finishes is restarted before the next.

The number of workers comes from `scripts/jest-workers.mjs`: three quarters of the CPUs, or one for
each GB of memory when that is less (#426, ADR-0094). Leave `--maxWorkers` out of the npm scripts: it
wins over the config, and a percentage counts CPUs alone. Pass it by hand to choose for one run.

## A Base Test Doesn't Use the Example

A fork deletes metrics, their logs, settings, categories and analytics with one command (ADR-0156). A test of anything else takes its
route, queue or row from the base: `/organizations`, an email queue, `createTestUser()`. A test of the example goes in the example's own
files, or between `// example-domain:start` and `// example-domain:end`. `__tests__/unit/remove-example-domain.test.ts` fails on a base file
that imports the example, and the second job of `fork-smoke.yml` on one that calls it.

## Coverage Thresholds

`npm run test:unit:coverage` and `npm run test:integration:coverage` exit non-zero when coverage
falls below these (`COVERAGE_THRESHOLDS` in `jest.config.mjs`); CI runs both:

- Unit: 60% statements, 40% branches, 55% functions, 60% lines
- Integration: 70% statements, 45% branches, 70% functions, 70% lines

Jest reads `coverageThreshold` only from the root config, never from a project, so the root picks
one project's set by `JEST_COVERAGE_PROJECT`, which each script sets (`coverage-thresholds-enforced`
D-01). Do not move thresholds back into a project: Jest ignores them there, and they went
unenforced that way until B-69. `__tests__/unit/jest-coverage-thresholds.test.ts` fails if one is.
A coverage run of one file is far below any threshold, so run it with `npx jest ... --coverage`
and no `JEST_COVERAGE_PROJECT`.

## Environment Access in Tests

Never use `process.env` directly in test files — ESLint blocks this.

- Unit tests: use `withTestEnv(async () => { ... })` helper
- Integration tests: env loaded via `jest.setup.ts`
- Reset cached env: `resetEnvCacheForTesting()` from `src/config/envManager.ts`

## Unit Test Structure

Use factory-style setup with mocked dependencies:

```typescript
function build() {
  const repo = {
    findById: jest.fn(),
    save: jest.fn(),
  } as jest.Mocked<XRepository>;
  const sut = new MyUseCase(repo);
  return { sut, repo };
}

describe("MyUseCase", () => {
  it("should do something when given valid input", async () => {
    const { sut, repo } = build();
    repo.findById.mockResolvedValue(makeMetric({ id: "abc" }));
    const result = await sut.execute({ id: "abc" });
    expect(result).toBeDefined();
  });
});
```

## Integration Test Setup

- `jest.setup.ts` starts no server: each request opens its own on a free port, through the helper
  below. A listen in a test takes port `0`; a unit test fails on a fixed one (#376)
- The suites run as `<app>-test`, set before anything loads (`jest.setup.integration-env.ts`), so a
  worker on the same broker shares no queue with them. A test names a queue through `QUEUES` or
  `APP_SHORT_NAME`, never as a string
- All tables truncated before each test (except `SequelizeMeta` and `SequelizeData`)
- The setup drains background work before truncating and before closing the database (ADR-0054).
  A test that needs work a handler started after responding — the verification email — awaits
  `drainBackgroundTasks()` from `@/utils/background-tasks.js`. Never a sleep or a polling loop
- Use `supertest` for HTTP assertions, always through `__tests__/helpers/request.ts`, never
  imported directly. supertest listens with no host, and on macOS such a listen can be given a
  port another process holds on loopback; the request then reads that process and fails as
  `Parse Error: Expected HTTP/` or `socket hang up` (#243). The helper listens on `127.0.0.1`.
  A server a test starts by hand does the same: `listen(0, LOOPBACK)`. A unit test fails on
  either rule broken
- A test that starts the app in a process of its own (`startEntry`) gives it a `PORT` from
  `freePort()` in `__tests__/helpers/free-port.ts`. The app listens on every address, and a port
  free on loopback can be held on another (#553). Its `afterAll` calls `stopEntries()`, so a failed
  `beforeAll` leaves no process behind
- Every request sent through that helper is held to the spec: a test that gets a status its operation
  does not list in `src/lib/openapi/openapi-docs.ts` fails and names both, whatever it asserts
  (`answers-in-the-spec.ts`, ADR-0118). Add the answer to the spec, not an exception to the check
- DB fixtures in `__tests__/integration/helpers/db-fixtures.ts` (`createUserRow`, `createMetricRow`,
  `truncateAllTables`, …)
- A test of an ordered query forces the case it checks: explicit ids and timestamps, arranged so
  insertion order and index order both disagree with the expected order. Never rely on rows
  inserted back to back getting distinct timestamps — that passes by luck and fails at random
  (ADR-0052)
- There are no shared domain factories: unit tests build entities locally (e.g. `makeUser` inside
  each auth test); `__tests__/unit/factories/` holds only `metric-settings.ts`

## Test File Relaxations

ESLint allows in test files only:

- `@typescript-eslint/no-explicit-any: "off"`
- `@typescript-eslint/no-unused-vars: "off"`
- `@typescript-eslint/no-require-imports: "off"`
