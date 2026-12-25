# ADR-0112 — A list cursor is checked at the edge, by the codec that wrote it

- **Status:** Accepted
- **Date:** 2026-12-10
- **Related:** issue #317 (findings Y12, Y21 and Q20 of the dated runs of 2026-11-14 and
  2026-11-29); kit `security-p3-2026-11-14`, D-05. Generalises the organization lists' cursor
  (`membership-cursor.ts`, `api-tooling-residuals` D-09) to every list. Extended by
  [ADR-0137](./adr-0137-a-request-date-is-iso-in-years-1-to-9999.md): the organization lists use this codec too

> **Status note (2026-12-25).** The cursor files moved from `infrastructure/http/` to `infrastructure/`
> ([ADR-0139](./adr-0139-each-boundary-rule-is-proved-by-name.md), #424 K46): the repository reads a cursor too, and
> persistence no longer imports from `http/`. The paths below are updated; nothing else changed.
>
> **Status note (2026-12-25, #436).** The spec said of `after` that any value but the last `nextCursor` answers 400, which
> decision 4 never did. It now says that a cursor from another `sort` is ignored and gives the first page (J28).

---

## Context

`GET /metrics`, `/metric-logs`, `/metric-categories` and `/metric-settings` page by an `after`
cursor: base64url of the JSON `{ sort, id, <the sort's key> }` of the last row a page read. Each
repository decoded it with a bare `JSON.parse` and used whatever came out. A hand-made cursor with
an id that is not a UUID, or a date that does not parse, reached Postgres and answered 500 on all
four. Nothing in a query schema looked at the value.

## Decision

1. **Each list declares its cursor once,** with `defineListCursor`
   (`src/shared/utils/list-cursor.ts`), in `infrastructure/<list>-cursor.ts`: the sorts the
   list takes (its schema's enum comes from there), the fields a cursor may carry with their kind
   (`date`, `number`, `string`, `boolean`), and the field each sort pages by.
2. **`decode` returns null** unless the value is unpadded base64url, 1 to 4096 characters, of a
   JSON object whose `sort` is one of the list's, whose `id` is a UUID, which carries its sort's
   field, and whose every declared field is of its kind. A date must be in the form `encode`
   writes, `toISOString`, in years 1 to 9999: JavaScript writes year 0 the same way, and Postgres
   refused it with a 500. A number must be finite. Undeclared fields are dropped. The alphabet is
   checked because Node's decoder skips characters outside it, so many strings named one cursor
   and each made a cache key of its own.
3. **The query schema refuses** a value `decode` rejects: `zListCursor(codec)`, 400 "Invalid
   cursor" on `query.after`. Blank, absent or null still means the first page.
4. **The repository decodes the string again with the same codec.** A valid cursor written for
   another sort is ignored, as before: the first page comes back.

## Options considered

- **Pass the decoded cursor down.** Rejected: each list's query type, use case and cache key would
  change, for no gain in safety, since both sides use one codec.
- **A hand-written codec per list,** as the organization lists have. Rejected: four more copies of
  the same checks, each free to drift.
- **Sign the cursor.** Rejected: a cursor only names a position in the caller's own rows, and
  every query is scoped to the caller; a forged position is harmless once its shape is checked.

## Consequences

- A cursor is decoded twice per request, which costs microseconds.
- `encode` writes the same bytes the repositories wrote, so a cursor issued before this still pages.
- The spec says what no list issued answers 400. The Schemathesis hook drops a generated `after` on these
  lists in a positive case, as it does on the organization lists (ADR-0104).
- A new list declares its cursor with `defineListCursor` and its schema uses `zListCursor`.

## Enforcement

- `__tests__/unit/shared/utils/list-cursor.test.ts`: what `decode` refuses, and that `encode`'s
  bytes are unchanged.
- `__tests__/integration/api/list-cursors.test.ts`: on each list, eight hand-made cursors answer
  400; a cursor the list issued pages to a different row for every sort it takes; a cursor for
  another sort is ignored; and a blank one is none. The non-UUID, bad-date and year-0 cases
  answered 500 before.

## Links

- `src/shared/utils/list-cursor.ts`; `zListCursor` in `src/constants/zod/zod-rules.ts`
- `src/features/public/metric/infrastructure/metric-cursor.ts` and its three siblings
