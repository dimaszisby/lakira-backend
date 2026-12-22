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
`@/features/<name>` for each of the six features, which the build rewrites from its own table.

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
- `docs/reference/configuration.md` — all 77 env vars
- `docs/explanation/decisions/` — 123 ADRs, one per file; check **Status** before trusting one
- `docs/reference/api/lakira-backend-openapi.json` — generated, CI-drift-gated, never hand-edited

`docs/internal/audits/saas-readiness/FINAL-AUDIT-SUMMARY.md` is the live risk status (as of the dated run of 2026-12-19, issue #431: GOLD. ADR-001 passes on every criterion, and every condition for GOLD is closed: C1 to C6 on the routes ADR-012 names, S1, S2 and X62, whose jobs now free their worker slot before they send. K3 and K61 are confirmed closed. No open P0 or P1. GOLD does not mean nothing is open: the new P2s are J60, J61 and J62 (a Redis that hangs or refuses writes) and J2 (details in a private advisory), beside #430 and Y64. Next: those P2s, then a dated run when a fix needs confirming)

## Task Defaults

Before proposing model, effort, plan mode, or subagent strategy for a non-trivial task, consult the **effort + model matrix** in user memory (`feedback-effort-model-matrix`). It was introduced as an experimental trial through **2026-07-02**; that date has passed and no review outcome is recorded here, so confirm with the user before treating it as settled. Keep flagging friction (delegation misfires, re-work, context loss).

**Commit & PR ownership:** Claude does not run `git commit`, `git push`, or `gh pr create`. Only the user does these manually. End every completed task with a ready-to-use PR message instead. Full rule: `.claude/rules/workflow.md` § Commit & PR Ownership.
