# ADR-0151 — The development server has one file watcher

- **Status:** Accepted
- **Date:** 2026-12-27
- **Related:** the [dependency policy](../../reference/security/dependency-policy.md)
- **Origin:** issue #504, found while fixing #307; the plan was approved by the owner on 2026-12-27

---

## Context

`npm run dev` ran two watchers, one inside the other: `nodemon --exec tsx watch`. `tsx watch` restarts the server when a
file it loaded changes. `nodemon` restarted it when any `.ts` or `.json` file in the repository changed, loaded or not. For
a test or the worker's own code that is a restart for nothing. For two files it is not, because the server reads them as
it starts and imports neither: `package.json`, which gives the app its name (ADR-0060), and `tsconfig.json`, whose aliases
`tsx` resolves `@/` with.

Two watchers also each passed a stop signal on. Under `docker stop` the server got it twice, and `tsx` killed it in the
middle of its shutdown.

`nodemon` cost 20 development packages, and an `npm audit` finding through `minimatch` that its newest release, 3.1.14,
does not fix.

## Decision

1. **`npm run dev` runs `tsx watch` alone,** as `npm run worker:dev` already did, and `nodemon` is removed.
2. **`--include` names `package.json` and `tsconfig.json`,** so a change to either still restarts the server. A new file the
   server reads as it starts, and does not import, is named there too.

## Options considered

- **Keep `nodemon` and accept the finding.** Rejected: it is moderate and never ships, but nothing is bought with it.
- **`node --watch`.** Rejected: Node runs TypeScript by removing its types, and does not resolve the `@/` alias or a
  `.js` import that names a `.ts` file. `tsx` does both, and the worker and the scripts use it too.
- **Leave `--include` out.** Rejected: after a new alias, the server would keep failing on it until restarted by hand.
- **`--include` every `.ts` and `.json` file, as `nodemon` watched.** Rejected: saving a test would restart the server.

## Consequences

- `npm audit` goes from 24 findings to 23. Production is unchanged at 2. The lockfile loses 20 packages and changes no
  version.
- Saving a test, or a file only the worker uses, no longer restarts the server. A change to `.env` never did.
- `docker stop` lets the server finish its shutdown, and the container exits with 0 instead of 143.
- `nodemon`'s `rs` command is gone. In `tsx`, Enter restarts the server.
- `package-scripts.test.ts` checks the whole command of every script that starts the server or the worker, so a wrapper
  around one fails it, and that `dev` names the two files.
