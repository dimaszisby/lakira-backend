# Lakira Backend Testing Strategy

**Status:** Active
**Last updated:** 2026-12-27

This document defines the execution order, responsibility, and gate intent of the Lakira backend test stack.

## 1. Testing Pyramid

Execution order (left-to-right):

`Static checks -> Unit tests -> Integration tests -> Contract tests`

- Static checks fail fastest and prevent low-signal runtime failures.
- Unit tests validate domain/use-case/controller logic in memory.
- Integration tests validate real app wiring with database dependencies.
- Contract tests validate externally visible API behavior against OpenAPI/consumer expectations.

## 2. Layer Commands

- Static checks:
  - `npm run lint`
  - `npm run typecheck`
  - `npm run format:check`
  - `npm run docs:openapi:check`
- Unit tests:
  - `npm run test:unit`
  - `npm run test:unit:coverage`
- Integration tests:
  - `npm run test:integration`
  - `npm run test:integration:coverage`
  - `npm run integration:local`
- Contract tests:
  - `npm run test:contract:schemathesis:local` (the `quick` profile: the spec's examples)
  - `npm run test:contract:schemathesis:local:gate` (adds coverage and fuzzing, seed 42; CI's)
  - `npm run test:contract:schemathesis:staging`
  - `npm run contract:local:gate` (builds, seeds and starts the API first, then runs the same `gate` profile)

## 3. CI Gate Expectations

- PR gate baseline:
  1. static checks green
  2. unit tests green
  3. integration tests green
  4. `contract_local` green, on the `gate` profile, so a body the spec admits and the API
     refuses fails the merge (#370), and so does a route that refuses everything it is sent (#248)
- Staging contract runs depend on deploy readiness + secrets.
- Coverage artifacts are retained for unit/integration and contract reports.

## 4. Ownership and Drift Control

- Backend platform owns test scripts/docs and keeps this strategy synchronized with CI.
- Any change to commands, thresholds, or required checks must update this file in the same PR.

## 5. What Each Layer Covers

| Layer         | What it tests                                                                                                     | Where it lives           | What it needs running                                                          | What fails it, beyond a failing test                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Static checks | Lint rules, types, formatting, and that the API spec matches the code                                             | The whole repository     | Nothing                                                                        | Any finding                                                                                 |
| Unit          | Entities, use cases, queries, controllers and middleware, with the database, Redis and every other adapter mocked | `__tests__/unit/`        | Nothing                                                                        | Coverage below the `unit` thresholds in `jest.config.mjs`                                   |
| Integration   | The real app over HTTP, and its repositories, queues and migrations                                               | `__tests__/integration/` | A migrated Postgres, Redis and RabbitMQ                                        | Coverage below the `integration` thresholds in `jest.config.mjs`                            |
| Contract      | The running API against its OpenAPI spec, with Schemathesis                                                       | `tests/contract/`        | The built API, its services, and the data `npm run seed:contract-tests` writes | A finding of the profile it runs, set in `tests/contract/schemathesis/scripts/run-local.js` |

Coverage counts only in the `:coverage` scripts, which CI runs.

- How to run each one: [run the test suites](../how-to/testing/run-the-test-suites.md).
- How a test is written here: `.claude/rules/testing.md`.
- Every script: [commands](../reference/commands.md#tests).
