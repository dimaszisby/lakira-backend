# Code Style

## ESM Imports

- Always use `.js` extension in import paths, even for TypeScript files (ESM convention)
- Use ES module syntax (`import`/`export`), never CommonJS (`require`/`module.exports`)
- Re-export a type with `export type { X }`. Each file compiles on its own (`isolatedModules`), so
  a plain `export { X }` of a type is a typecheck error (TS1205): compiled alone, it would name
  an export that does not exist at run time
- Use the path alias `@/*` for `src/*` (`@/utils/...`, `@/config/...`). It is the only prefix:
  the build rewrites no other, so `@utils/*` and `@config/*` were removed and lint refuses them
  (ADR-0092). Under it, `tsconfig.json` maps a short `@/features/<name>` for each feature to its
  audience directory (`@/features/metric/...` is `@/features/public/metric/...`). That is the one
  list of them: Jest and the build read it through `scripts/feature-aliases.mjs`

## Naming Conventions

- **Files**: kebab-case for features/modules, PascalCase for entity classes (`AuthUser.ts`)
- **Feature directories**: kebab-case (`metric-settings`, `metric-log`)
- **Booleans**: `is*` or `has*` prefix (`isPublicProfile`, `goalEnabled` for domain flags)
- **Enum values**: lowercase strings (`"owner" | "admin" | "member"`, `"manual" | "automatic"`)

## Logging

- Use Winston logger (`src/utils/logger.ts`) in application code
- Logs go to **stdout only** — the app creates and retains no log files (ADR-0041). Collection is
  the platform's job. `LOG_LEVEL` controls verbosity; see
  `docs/how-to/development/read-application-logs.md`
- `console.log` with `[DB PROCESS]`/`[DB ERROR]` prefix is acceptable only in migration files
- ESLint warns on bare `console.log` everywhere it lints, tests included. It is off for
  `scripts/**` and `src/config/config.cjs`; `src/migrations/**` is not linted at all
