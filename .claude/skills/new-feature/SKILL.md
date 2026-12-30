---
name: new-feature
description: Scaffold a complete DDD feature with all layers. Use when the user wants to create a new feature, module, or domain entity in src/features/.
disable-model-invocation: true
argument-hint: "[feature-name] [brief description]"
---

# Scaffold a New DDD Feature

Create a complete feature module at `src/features/<audience>/$0/` following this project's Domain-Driven Design architecture. `<audience>` is `public` for an org-scoped product feature (metric, metric-log, analytics, …) or `shared` for a cross-cutting one (auth). Ask if the description does not make it clear. Below, `<slice>` means `src/features/<audience>/$0`.

## Steps

1. **Read reference features** to match the exact patterns used in this codebase:
   - `src/features/public/metric-category/` — simple feature (entity, value objects, use cases, queries, cache)
   - `src/features/public/metric-log/` — complex feature (access checks, a queue handler, query repos)
   - Read the `.claude/rules/architecture.md` for architectural constraints

2. **Create the domain layer** (`<slice>/domain/`):
   - `entities/{EntityName}.ts` — private constructor, `static fromPersistence()` factory, getter methods, business logic methods, `private touch()` for updatedAt
   - `repositories/{EntityName}Repository.ts` — interface defining CRUD + query methods

3. **Create the application layer** (`<slice>/application/`):
   - `use-cases/` — one class per write operation, constructor-injected deps (repo + ports), `async execute(input): Promise<Result>`
   - `queries/` — one class per read operation, same pattern
   - `ports/` — interfaces for external services if needed (cache, notifications, etc.)

4. **Create the infrastructure layer** (`<slice>/infrastructure/`):
   - `http/schema.zod.ts` — Zod schemas using base rules from `src/constants/zod/zod-rules.ts`, error messages from `ZodMessages` in `src/constants/zod/zod-messages.ts`, OpenAPI metadata via `.openapi()`
   - `http/controller.ts` — use `catchAsync`, `pickValidated`, `successResponse` for success and `throw new AppError(...)` for failures (there is no `errorResponse()`); it receives the built feature as an argument and builds nothing (step 5)
   - `http/router.ts` — factory `createXRouter(feature)`, middleware pipeline: `router.use(authMiddleware)` first, then per route any rate limiter → `requireJsonObjectBody()` → `validate(schema)` → handler, then `methodNotAllowed()` catch-alls (see `.claude/rules/api-design.md`)
   - `http/dto.ts` — response DTOs if needed
   - `persistence/models/{name}.sequelize.ts` — Sequelize model; one model file per feature also exports `registerXModels(sequelize)` and `associateXModels(models)`, which `src/infrastructure/db/models.ts` calls
   - `persistence/repositories/{Name}RepositorySequelize.ts` — implements domain repository interface
   - `persistence/mappers/{Name}Mapper.ts` — `toDomain(row)`; the repository writes a row's fields itself, and the model's `underscored: true` maps them to `snake_case` columns

5. **Create the wiring files**:
   - `feature.ts` — instantiates repos, providers and use cases. `overrides` is how a test replaces one, and `architecture.test.ts` requires its default:

     ```ts
     export type XFeatureOverrides = { repo?: XRepository };

     export const buildXFeature = (overrides: XFeatureOverrides = {}) => {
       const repo = overrides.repo ?? new XRepositorySequelize();
       return { createX: new CreateX(repo) };
     };
     ```

     When the feature needs another feature's adapter, `src/composition/` supplies it in a first parameter, before `overrides`: `{ metricAccess }: XFeatureDeps`. See `src/features/public/metric-category/feature.ts`

   - `feature.ts` also exports `type XFeature = ReturnType<typeof buildXFeature>`
   - `index.ts` — export `createXRouter` and re-export `public.ts` (no router instance, no `buildXFeature`, which `src/composition/` takes from `feature.ts`); imported only by `src/app.ts`, which calls `createXRouter(features.x)` when mounting it
   - the controller exports `createXController(feature: XFeature)`, returning its handlers; `createXRouter(feature)` builds it. No module-level feature slot, no `override*ForTest` hook (ADR-0072)
   - add the feature to `AppFeatures` and `buildWiredFeatures` in `src/composition/features.ts`
   - `public.ts` — the cross-feature surface other features may import (ADR-0044). It must not import routers or `feature.ts`
   - add the `@/features/$0` path alias to `tsconfig.json`, alongside the existing ones: both the bare form and the `/*` form. Jest and the build read it from there (`scripts/feature-aliases.mjs`), and `__tests__/unit/feature-aliases.test.ts` fails while a feature is missing

6. **Register the feature**:
   - Register Sequelize model in `src/infrastructure/db/models.ts`
   - Mount router in `src/app.ts` (`createApp`) under the appropriate API path

7. **Add Zod base rules** if new field types are needed:
   - Add reusable validators to `src/constants/zod/zod-rules.ts` (prefix with `z`)
   - Add error messages to `src/constants/zod/zod-messages.ts` under a new domain key

## Critical Conventions

- All imports use `.js` extensions (ESM)
- Path alias: `@/*` for `src/*`, the only one (ADR-0092)
- Domain layer has ZERO infrastructure imports
- Throw a `DomainError` subclass in domain, application and repository code and `AppError` in HTTP code, never raw `throw new Error()`
- Double quotes, semicolons, 2-space indent
- Feature name in kebab-case for directory, PascalCase for classes
