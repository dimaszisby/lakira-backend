# ADR-0139 — Each boundary rule is proved by name, and covers the files the inner layers may import

- **Status:** Accepted
- **Date:** 2026-12-25
- **Related:** issue #424 (findings K41 and K46 of the dated run of 2026-12-16). Extends
  [ADR-0074](./adr-0074-boundary-rules-cover-all-of-src.md) and
  [ADR-0078](./adr-0078-relative-paths-and-contracts-in-the-inner-layers.md) (the inner layers import from a list), and
  decision 6 of [ADR-0044](./adr-0044-feature-boundaries-and-their-frozen-exceptions.md) (a rule is trusted once it is seen
  to refuse). Moves the files of [ADR-0112](./adr-0112-list-cursors-are-checked-at-the-edge.md)
- **Origin:** the plan for #424, approved by the owner on 2026-12-25

> **Status note (2026-12-30).** The last consequence no longer holds: neither of the two mappers imports a response type from
> `http/` any more (#550).

---

## Context

- **A deleted rule went unnoticed.** The lint tests asked only whether an import was refused. Since ADR-0074 an inner layer
  imports from a list, so most forbidden imports are refused twice: by the rule that explains the mistake, and by the list.
  The rules against `AppError`, infrastructure and application code could each be deleted, and every case still passed.
- **The lists let files in without looking at them.** Eight single files are on them, such as the logger, `envManager` and
  `date-io`. Each could import anything but a feature, so an import added to one of them reached the domain or the
  application unseen.
- **Four repositories imported from the HTTP adapter.** Each list's cursor file sat in `infrastructure/http/`, because the
  request schema checks the cursor. The repository reads the same cursor, so it imported from `http/` too.

## Decision

1. **Every import rule has a name in the tests, and is seen to refuse an import itself.**
   `feature-boundaries.by-rule.lint.test.ts` lists each kind of file with the rules that apply to it. It fails when a rule
   leaves a block, when a new rule has no import that proves it, and when a new block has no file listed.
2. **Each single file on an inner layer's list has a list of its own.** It takes the domain's, unless
   `LEAF_MODULE_IMPORTS` in `eslint.config.mjs` names it with exactly what it imports today. The blocks are built from the
   two lists, so a file added to one is covered from the start.
3. **Persistence imports nothing from `http/`.** What both adapters need sits beside them, in the feature's
   `infrastructure/`. The four `<list>-cursor.ts` files moved there, unchanged.

## Options considered

- **Delete the masked rules, since the list refuses the same imports.** Their messages say what to do instead: throw a
  `DomainError`, declare a port. The list's message can only say that the import is not on it.
- **Put the cursor behind a port in the domain.** A cursor is how a list is paged over HTTP and SQL, and no use case reads
  it: each passes it through as a string. A port would add an interface that nothing swaps.
- **Hold what the listed files import, and so on down.** One level is where the inner layers meet the outside. The logger
  needs the request id and winston, and following those would end up listing most of `src/shared/middleware`.

## Consequences

- A new import in the logger, `client-ip`, `envManager` or `app-name` needs an entry in `LEAF_MODULE_IMPORTS`, with a reason.
- Adding, removing or moving a boundary rule changes the table in the test, on purpose.
- Two mappers in `infrastructure/mappers/` (metric-category's and auth's) still import a response type from `http/`. They
  build responses, so they belong to the HTTP side; this rule covers `infrastructure/persistence/` only.

## Verification

- `__tests__/unit/feature-boundaries.by-rule.lint.test.ts`. On 2026-12-25 eleven breaks were made to `eslint.config.mjs` on
  purpose, among them deleting each of the masked rules, and the test failed on every one.
