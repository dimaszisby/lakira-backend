# ADR-0136 — A query number is written as JSON writes one, and a log search matches a value

- **Status:** Accepted
- **Date:** 2026-12-25
- **Related:** issue #416, and finding J24 of issue #436. Extends
  [ADR-0118](./adr-0118-spec-lists-pipeline-answers-and-integer-queries-take-digits.md) decision 3, which set the rule
  for whole numbers and left this filter for its own issue
- **Origin:** the plan for #416, approved by the owner on 2026-12-24, who chose what a search for text answers

---

## Context

`GET /metric-logs` filters by value (`filter[logValue]`) and searches by value (`q`). Both read the text with `Number()`,
and answered 200 to requests that meant something else:

- `0x10` was 16 and `" 5 "` was 5. A filter sent twice used the first value and dropped the second.
- The filter was applied only when truthy, so `filter[logValue]=0` answered every log.
- A search that was not a number was dropped, so `q=morning` answered every log. The spec described the search as
  looking at "log notes/metadata", which a log does not have.

## Decision

1. **A query number is `zQueryNumber({ min })`** (`src/constants/zod/zod-rules.ts`), read by `parseQueryNumber`
   (`src/shared/utils/query-number.ts`): digits, with an optional sign, decimal part and exponent. Anything else, a blank
   or a repeated parameter included, is refused with 400 `Must be a number written in digits, such as 12.5`. A number
   below `min` keeps the bound's own message. A whole number stays `zQueryInteger`.
2. **A filter applies when a value was sent**, so `0` filters.
3. **A log search is read by the same function**, and a search that is not a number matches no log: an empty page with a
   total of 0. The spec says so.

| Request to `GET /metric-logs` | Before             | Now                   |
| ----------------------------- | ------------------ | --------------------- |
| `filter[logValue]=0`          | Every log          | The logs with value 0 |
| `filter[logValue]=0x10`       | Logs with value 16 | 400                   |
| The filter sent twice         | The first value    | 400                   |
| `q=0x10`                      | Logs with value 16 | No logs               |
| `q=morning`                   | Every log          | No logs               |
| `filter[logValue]=1e-7`       | The logs with it   | The same, on purpose  |

## Options considered

- **Refuse exponents,** as #416 suggested and ADR-0118 does for whole numbers. Rejected: `1e-7` is a number to the spec's
  `type: number`, and JavaScript writes 0.0000001 that way, so a correct client would get a 400.
- **Answer 400 to a search that is not a number.** Not chosen by the owner: the search box sends the text while it is being
  typed, so a user would see an error halfway through.
- **Keep answering every log to such a search.** Not chosen by the owner: it looks as if the search did nothing, and
  `q=0x10` would have joined it.

## Consequences

- A client that sent a hex, padded or repeated `filter[logValue]` now gets a 400.
- The frontend's search box shows its empty state for text, where it showed the whole list.
- A new query parameter that takes a number which need not be whole uses `zQueryNumber`; `.claude/rules/validation.md` says so.

## Enforcement

- `__tests__/unit/constants/query-number.test.ts`: the reader, the rule, and both spellings of the filter.
- `__tests__/unit/features/metric-log/infrastructure/persistence/MetricLogQueryRepositorySequelize.test.ts`: 0 reaches the
  query, and a search that is not a number runs none.
- `__tests__/integration/api/metric-log.test.ts`: the table above over HTTP, and the largest and smallest doubles.
