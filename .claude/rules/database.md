---
paths:
  - "src/migrations/**"
  - "src/**/persistence/**"
  - "src/infrastructure/db/**"
  - "src/config/db.ts"
  - "src/config/config.cjs"
---

# Database Conventions

## ORM & Driver

Sequelize v6 with PostgreSQL. Connection configured in `src/config/db.ts`.

## Migration Files

- Location: `src/migrations/`
- Format: **CommonJS** (`.cjs`) — Sequelize CLI requires it
- Naming: `YYYYMMDDHHMMSS-description.cjs`
- Wrap in a transaction, except a `CREATE INDEX CONCURRENTLY` migration, which Postgres refuses
  inside one. Four do so, the `20251217170000` to `20251217170030` index migrations; each runs its
  statements one by one. A new index on a large table does too, and first runs
  `DROP INDEX CONCURRENTLY IF EXISTS` on its own name: cut off, by the lock limit say, a build
  leaves an invalid index, which `IF NOT EXISTS` alone skips on the rerun, reporting success
- On staging and production a migration waits at most 10 s for a lock (`lock_timeout` in
  `config.cjs`, #447 H71). Past it Postgres refuses the statement and the deploy fails before the
  release goes out; re-run the job. Without the limit, an `ALTER TABLE` behind one long query held
  up every read of its table for as long as the deploy job ran
- Always include both `up` and `down` methods
- Use `console.log("[DB PROCESS] ...")` / `console.error("[DB ERROR] ...")` for migration logging

```javascript
module.exports = {
  up: async (queryInterface, Sequelize) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log("[DB PROCESS] Creating table...");
      await queryInterface.createTable(
        "my_table",
        {
          /* columns */
        },
        { transaction },
      );
    });
  },
  down: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("my_table", { transaction });
    });
  },
};
```

## Model Registration

- Models defined in feature's `infrastructure/persistence/models/`
- Each feature exports `registerXModels(sequelize)` and `associateXModels(models)` from one of its
  model files (e.g. `registerAuthModels` in `shared/auth/.../models/user.sequelize.ts`); individual
  model files export their own `associateX` helpers
- All models registered in `src/infrastructure/db/models.ts` (cached singleton)
- A model declares no lifecycle hook: a rule belongs to the entity, and a bulk update skips a hook
  anyway (#391 Q41). The user model's password hooks are the one exception, and
  `architecture.test.ts` fails on another. They change nothing: they refuse a password that is not a
  bcrypt hash, so a script or a fixture hashes it with `BcryptPasswordHasher` first (#437 J48)
- DB column names use `snake_case`; domain properties use `camelCase`

## Repository + Mapper Pattern

```
Domain:          XRepository (interface in domain/repositories/)
Infrastructure:  XRepositorySequelize implements XRepository  (never *RepoSequelize; a test fails on one, #375)
Mapper:          XMapper.toDomain(row)
```

- Repositories return domain entities, never Sequelize models
- A mapper reads a row into the domain; no mapper has a `toPersistence`. A repository writes a
  row's fields itself, and the model's `underscored: true` maps them to `snake_case` columns
- A repository converts no row itself, and `architecture.test.ts` fails on one that does (#446). Two
  things are not a row and stay where they are: the result of a query that computes (analytics, the
  log statistics), and an entity the category cache rebuilds from the JSON it stored
- A mapper builds no response: that is `infrastructure/http/`'s, in `dto.ts` or `presenter.ts`
- Repository methods: `create()`, `findById()`, `save()`, `findByX()`, `existsX()`, and only those
  something calls: `architecture.test.ts` fails on an entity or repository method nothing does (#446)

## Edits

An edit that reads a row and writes it back reads it through a `…ForUpdate` method and saves it in the same
transaction (ADR-0157): `save` takes the `tx`. Without the lock, the second of two edits sent together undoes
the first. Inside, every call passes the `tx`, and the caches are cleared after the commit. An edit that locks
a category and a metric locks the category first, as a category's delete does (ADR-0158).

## Query ordering

ADR-0052. Two rules, both about getting the same rows back in the same order every time.

- **An order that feeds `limit`, pagination, or a "first"/"latest" pick ends with `id`**, in the
  same direction as the key before it. Postgres returns rows that tie on every sort key in any
  order, and at a `limit` boundary a tie changes _which_ rows come back. Add `id` even where a
  unique constraint already makes the leading key unique.
- **Metric logs are ordered, filtered and dated by `loggedAt`**, never `createdAt`. `loggedAt` is
  when the value was measured; `createdAt` is when the row was inserted, and they differ for every
  backfilled log.

```ts
order: [
  ["loggedAt", "DESC"],
  ["id", "DESC"],
],
```

The list endpoints' `buildOrder` helpers follow the same shape for every sort field. Raw SQL does
too: `ORDER BY priority NULLS LAST, ms.created_at DESC, ms.id DESC`.

## Sequelize CLI Config

- There is no `.sequelizerc`: every `migrate:*` script passes `--config src/config/config.cjs` and
  `--migrations-path src/migrations` explicitly. Running `npx sequelize-cli` by hand needs both flags
- Environment-specific connection strings: `DEVELOPMENT_DATABASE_URL`, `TEST_DATABASE_URL`, etc.
- SSL enabled for staging/production (`dialectOptions.ssl`)
