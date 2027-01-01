# Contributing

## Branch Model

All changes flow through a promotion chain — never PR directly into `staging` or `main`:

```
<type>/<issue>-<slug>  →  dev  →  staging  →  main
```

- **work branches**: branch off `dev`, named `<type>/<issue>-<slug>`, such as `feat/123-refresh-token-rotation`: a Conventional Commits type (`feat/`, `fix/`, `docs/`, `chore/`, `ci/`, `refactor/`), the number of the issue and a slug. Target `dev` in your PR. See `.claude/rules/workflow.md` § Branching Convention.
- **dev → staging**: promoted via CI after passing all checks.
- **staging → main**: the owner releases it after a manual sign-off ([steps](docs/how-to/ci-cd/release-to-main.md)). [`CHANGELOG.md`](CHANGELOG.md) lists what each numbered release added; don't edit it in your PR, since it is written from the commit titles.

## Commit Conventions

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <summary>

feat(metric-log): add cursor-based pagination
fix(auth): prevent token reuse after logout
refactor(analytics): extract shared cache port
docs(readme): add forking section
```

Common types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`.

## Code Style

Follow `.claude/rules/code-style.md`:

- 2-space indent, double quotes, semicolons, trailing commas everywhere (Prettier 3 default `all`).
- ESM imports with `.js` extensions, through the path alias `@/*` (the only prefix; `@/features/<name>` is a short form under it).
- camelCase for variables/functions, PascalCase for classes/types, kebab-case for files.

Run `npm run lint:fix && npm run format:write` before committing.

## Testing

See `docs/explanation/testing-strategy.md` for the full approach.

Quick reference:

```bash
npm run db:migrate:test     # once, and after every new migration
npm test                    # unit + integration
npm run test:unit           # unit only
npm run test:integration    # integration (requires Docker services)
npm run typecheck           # TypeScript check
```

New features require tests. Bug fixes should include a regression test where feasible.

## External PRs

This project is currently maintained by a single developer. External pull requests are welcome but response time is best-effort. Open an issue first for significant changes to discuss approach before writing code; the issue forms and labels are described in [`docs/reference/issue-tracker.md`](docs/reference/issue-tracker.md). A security problem is never an issue: report it as [`SECURITY.md`](SECURITY.md) says.
