# ADR-0128 — A fork drops the example domain with a migration

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:**
  - issue #460 (finding G24 of the dated run of 2026-12-23; #456);
  - follows [ADR-0051](./adr-0051-fork-proven-in-ci.md) (a fresh fork is proven by running one), for the step after the printed ones.
- **Origin:** the owner approved it on 2026-12-24, in the plan for #460.

> **Status note (2026-12-30).** The decision stands. The copy is no longer made by hand:
> [ADR-0156](./adr-0156-one-command-removes-the-example-from-a-fork.md)'s command adds this migration, with the rest of the
> example's removal.

---

## Context

The fork tutorial told a fork to delete `src/migrations/2025*-*metric*` with the example domain. Later
migrations still alter those tables, so an empty database stopped at `20260208174550` with `relation
"public.metrics" does not exist`, and the refresh-token, organization and membership tables were never
created.

The files cannot be sorted into a domain set and a base set. `20260510000005` and `20260510000006` also change
`processed_messages`, and `20260816000001` also drops `enum_users_role`.

## Decision

1. **A fork deletes no migration.** It adds one, which drops the four metric tables and their two enum types
   after every other migration has run.
2. **The template ships that migration as `scripts/templates/drop-example-domain.cjs`.** It is outside
   `src/migrations/`, so the template never runs it. The tutorial gives the command that copies it in under a
   current timestamp.
3. **It drops without `CASCADE`, in one transaction.** A fork's own table that still points at a metric table
   fails it, and nothing changes.
4. **Its `down` refuses.** The data is gone, and empty tables would look like a rollback that worked.

## Options considered

- **Skip each metric step when its table is absent.** Rejected: it edits five migrations that databases have
  already run, against the rule that an existing migration is immutable, and every later migration would have
  to remember the guard.
- **A longer list of files to delete.** Rejected: three of them would need editing by hand, and it does
  nothing for a fork that already has a database.
- **A script that deletes and rewrites the migrations.** Rejected: it is the same edit, made by a tool that
  must be kept in step with every new migration.

## Consequences

- No shipped migration changes, so a database that has run them all sees nothing.
- It works for a fork with a database in use, and deletes the example's data there.
- A fork keeps the metric migrations as history: a new database creates the tables, then drops them.
- A fork that later pulls an upstream migration altering a metric table must leave it out: the table is gone.
- A new example table or enum type must be added to the template. The integration test fails on a new
  `enum_metric*` type or a new table that points at a metric table, not on an unrelated new table.
