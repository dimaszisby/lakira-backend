# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Lakira Backend is an Express.js REST API built with TypeScript using Domain-Driven Design (DDD) with feature slices. It uses Sequelize ORM with PostgreSQL, JWT authentication, Zod validation, and Redis caching.

**Node version**: 24.x (see `.nvmrc`)
**Module system**: ESM (`"type": "module"`)

## Rules & Conventions

Detailed rules are in `.claude/rules/`:

- `architecture.md` — Feature-Slice DDD patterns, dependency rules, entity conventions
- `code-style.md` — Formatting, naming, ESM imports, logging
- `testing.md` — Jest setup, test structure, coverage thresholds
- `security.md` — Middleware stack, auth flow, rate limiting, sensitive data
- `api-design.md` — HTTP conventions, Zod schemas, DTO patterns
- `database.md` — Sequelize models, migrations, query patterns
- `validation.md` — Input validation rules
- `environment.md` — Env var handling
- `commands.md` — All development, test, build, and migration commands
- `workflow.md` — Plan mode, task management, core principles
- `documentation.md` — Doc kit rules: when to create docs, folder placement, kit sizing, todos convention

## Architecture

Feature-Slice DDD with manual dependency injection. Entry point: `src/server.ts`. Path alias: `@/*` → `src/*`, the only prefix (ADR-0092); `tsconfig.json` also maps a short
`@/features/<name>` for each of the six features, the one list, which Jest and the build read.

## Documentation

`docs/` is organised by reader purpose (Diátaxis). **Placement rules: `.claude/rules/documentation.md`** —
consult it before creating any document.

|                     |                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `docs/tutorials/`   | Learning — getting started, first feature slice, fork & rebrand                          |
| `docs/how-to/`      | Task recipes — development, testing, ci-cd, security                                     |
| `docs/reference/`   | Lookup — API spec, DB schema, configuration, commands, CI, security controls             |
| `docs/explanation/` | Understanding — C4 architecture, **ADR registry**, testing strategy, product scope       |
| `docs/internal/`    | Working material — doc kits, audit runs, incidents, todos, archive. **Deleted on fork.** |

Frequently needed:

- **GitHub Issues** — every open item, ranked by labels; **"what's next" is
  `gh issue list --state open --label state:ready`** (`.claude/rules/workflow.md` § What's next,
  `docs/reference/issue-tracker.md`). Every task starts from an issue (ADR-0085)
- `docs/internal/initiatives/backend-debt-register/register.md` — frozen on 2026-10-29; its first
  table maps each old `B-NN` and `O-NN` to its issue
- `docs/reference/commands.md` — canonical npm scripts (do not keep a second copy elsewhere)
- `docs/reference/configuration.md` — every env var
- `docs/explanation/decisions/` — the ADRs, one per file; check **Status** before trusting one
- `docs/reference/api/lakira-backend-openapi.json` — generated, CI-drift-gated, never hand-edited

`docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md` is the live risk status: its first paragraph is the current verdict and what stands in its way.

## Task Defaults

**Commit & PR ownership:** in this repository Claude commits, pushes a feature branch and opens its pull request into `dev`, once the owner has approved the plan and the gates pass. The owner chooses the work and merges. Never merge, force-push, push to `dev`, `staging` or `main`, skip a hook, or add Claude attribution. Full rule: `.claude/rules/workflow.md` § Commit & PR Ownership (ADR-0126).

**Bugs:** a normal bug needs no approval; an outage and a security hole have flows of their own. Full rule: `.claude/rules/workflow.md` § Bugs.
