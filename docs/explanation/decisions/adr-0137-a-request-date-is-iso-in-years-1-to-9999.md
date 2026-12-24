# ADR-0137 — A request date is written in ISO 8601, and falls in years 1 to 9999

- **Status:** Accepted
- **Date:** 2026-12-25
- **Related:** issue #421 (findings K20 and K21), and finding J22 of issue #436. Extends
  [ADR-0112](./adr-0112-list-cursors-are-checked-at-the-edge.md) to the organization lists
- **Origin:** the plan for #421, approved by the owner on 2026-12-25

---

## Context

Postgres has no year 0. A date in it passed the request schemas, and the API answered 500 on a log, the log statistics,
both analytics routes and the metric settings. A page cursor that held one did the same on the two organization lists,
whose own codec took any text `new Date()` reads.

The settings dates were read with `z.coerce.date()`, which is `new Date(value)`. So `5` was stored as 1970, 30 February as
2 March, and `Jan 5 2020` as the 4th on a host ahead of UTC, all with a 200.

## Decision

1. **A date in a request falls in years 1 to 9999, in UTC.** `isStorableDate` (`src/shared/utils/storable-date.ts`) judges
   the date and not its text, since an offset can move `0001-01-01` into year 0 and `9999-12-31` into year 10000. Outside
   the range the answer is 400 `Must be in years 1 to 9999, in UTC`.
2. **It is written in ISO 8601.** `zISODateTime` and `zUTCDateTime` take a date and time. `zDateOptional`, for the settings,
   takes a day too, read as midnight UTC, and refuses anything else with 400 `Invalid date format`. No schema uses
   `z.coerce.date()`.
3. **The organization lists' cursor is `defineListCursor`**, as on the other lists, and the date in a cursor is held to the
   same range by the same function.
4. **The spec states the whole form as a pattern** on each request date (`requestDatePattern`), and its description gives
   the range. Every date the pattern admits, the API accepts. The pattern also refuses `0001-01-01` with a `+` offset and
   `9999-12-31` with a `-` one, some of which the API takes, since a pattern cannot compute the UTC date.

| Settings date sent        | Before                                 | Now  |
| ------------------------- | -------------------------------------- | ---- |
| `2025-01-31`              | That day                               | Same |
| `2025-01-31T00:00:00Z`    | That day                               | Same |
| `2025-02-30`              | 2 March                                | 400  |
| `5`                       | 1 January 1970                         | 400  |
| `Jan 5 2020`              | The 4th or the 5th, by the host's zone | 400  |
| `0000-01-01`              | 500                                    | 400  |
| `+012345-01-01T00:00:00Z` | 500                                    | 400  |

## Options considered

- **Turn the database's error into a 400.** Rejected: a read would still reach the database to learn that its input is
  wrong, and the message would not name the field.
- **Refuse the text `0000` only.** Rejected: `0001-01-01T00:00:00+14:00` still answered 500, and
  `9999-12-31T23:59:59-12:00` was stored in year 10000, which no page cursor holds.
- **A pattern that only refuses year 0.** Rejected after the contract check failed on it: that check draws from the pattern
  and not from `format`, and `""` fitted.
- **A narrower range, such as 1900 to 2100.** Rejected: that is a product rule, and nobody asked for one.
- **Take only a date and time in the settings,** as the spec's `format: date-time` says. Rejected: the settings hold days,
  and a client that sends one means its midnight in UTC.

## Consequences

- A client that sent a settings date in another form gets a 400. The frontend sends ISO dates.
- A cursor of the organization lists issued before the deploy answers 400 once; the client starts again at the first page.
- Settings already stored from a misread date stay as they are: nothing in the row shows it.
- A bucket's label is its local time, so at the last hours of the range it can read year 10000 in a zone ahead of UTC.
- A new request date uses one of the three rules; `.claude/rules/validation.md` says so.

## Enforcement

- `__tests__/unit/constants/request-dates.test.ts`: the function, the three rules, both settings bodies and both analytics
  routes' schemas.
- `__tests__/unit/features/auth/infrastructure/http/membership-cursor.test.ts`: what the organization lists' cursor refuses.
- `__tests__/unit/openapi-request-rules.test.ts`: each request date's pattern in the spec admits only what the route
  accepts.
- `__tests__/integration/api/request-dates.test.ts`: all of it over HTTP, and both ends of the range in five time zones.
