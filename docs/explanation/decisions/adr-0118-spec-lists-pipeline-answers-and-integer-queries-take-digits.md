# ADR-0118 — The spec lists every answer of the shared pipeline; integer queries take digits only

- **Status:** Accepted
- **Date:** 2026-12-15
- **Related:** issue #374 (findings Z20 and Z23, dated run of 2026-11-29). Widens
  `openapi-contract-polish` D-03, which added 413 and 415 to the operations that take a body,
  and keeps the rule `getOpenApiDocumentation` already applies to 429 (caveat C3, V5).
  Extended by [ADR-0136](./adr-0136-a-query-number-is-written-as-json-writes-one.md), which sets
  the rule for a number that need not be whole.
- **Origin:** the plan of #374, approved by the owner on 2026-12-15, who chose to document the
  pipeline's answers on each operation and the production HTTPS 403 once

> **Status note (2026-12-25).** Two statements below changed with [ADR-0138](./adr-0138-a-request-is-taken-as-sent-or-refused.md)
> (#423). Decision 3's "a repeated parameter included" was not true over HTTP until then: `hpp()` reduced it to its last value
> before the schema saw it. And the dummy-data `count` fields no longer keep `z.coerce.number()`: they are `z.number().int()`.
>
> **Status note (2026-12-25, #436).** The generator also adds a `304` to every GET, the probes included: Express puts an `ETag` on
> each 200 and answers a matching `If-None-Match`, and the spec said so on the two analytics routes only (J25).
> `openapi-checks.ts` fails on a GET without it. What one operation alone can answer is still written by hand, and nine such
> answers were missing (J21). So `jest.setup.ts` now holds every request the integration suite sends to the spec: a test that
> gets a status its operation does not list fails, and names both.

---

## Context

- **Z20.** The middleware every request passes through can answer what most operations do not
  document. `express.json` reads a body sent to any operation behind it, one that declares none
  included, and answers 400 for malformed JSON, 413 for a body over `REQUEST_BODY_LIMIT` and 415
  for an unsupported charset or encoding. The generator added 413 and 415 only to the 25
  operations with a request body, and `GET /auth/profile` and `GET /admin/_ping` documented no 400. `errorHandler` can answer 500 anywhere; `/admin/_ping` and `/health` documented none. In
  production a request over plain HTTP gets 403 `HTTPS is required` on every operation but the
  probes, and the spec said so nowhere.
- **Z23.** Thirteen integer query parameters (`limit`, `page`, `logsLimit`) were
  `z.coerce.number().int()`. That is `Number(value)`, which reads `"0x10"` as 16, `"1e1"` as 10
  and `" 5 "` as 5: the API answered 200 to values the spec's `type: integer` refuses.

## Decision

1. **The generator adds the pipeline's answers to each operation they apply to**, the way it
   adds 429, keeping an operation's own text where it wrote one:
   - `400`, `413` and `415` on every operation except the `Health` probes, which are mounted
     ahead of the parsers;
   - `500` on every operation, the probes included.

   `scripts/openapi-checks.ts` fails on an operation that lacks one, so a route registered later
   cannot drop them.

2. **The production HTTPS 403 is stated once**, in the document's `info.description`, with the
   parser's answers. It is not added to each operation: a client that uses HTTPS never gets it,
   and the seven operations that document a role 403 keep their own text.
3. **An integer query parameter is `zQueryInteger({ min, max })`** (`src/constants/zod/zod-rules.ts`):
   digits only, then the bounds. Anything else, a repeated parameter included, keeps its type and
   is refused with 400 `Must be a whole number written in digits`; a value out of bounds keeps the
   bounds' own message. The generated parameter schema is unchanged: `type: integer` with the same
   bounds and default.

## Options considered

- **Add the HTTPS 403 to each operation.** It would touch 43 operations for an answer no
  HTTPS client sees, and the seven with a role 403 would need text covering both.
- **Keep Z20 on purpose and describe the pipeline only in the document's description.** That
  documents the parser's answers once, but a client generated from the spec would still not
  type them on the operations that can give them.
- **Refuse a body on an operation that declares none.** That changes behaviour and needs a
  parser per route, for a case no client relies on.
- **`z.string().regex(...).transform(Number).pipe(...)` for Z23.** It also works, but the
  generator then renders the input side, a string with a pattern, and the spec's parameter types
  would change. A preprocess that converts only digit strings leaves the documented schema as it
  was.

## Consequences

- The spec gains 400, 413, 415 and 500 entries on the operations that lacked them; a generated
  client sees more error types, and no success shape changes.
- A request that sent `limit=0x10`, `limit=1e1` or a padded number now answers 400 where it
  answered 200. `"007"` still reads as 7.
- A new integer query parameter uses `zQueryInteger`; `.claude/rules/validation.md` says so.
- It is for the query string only. The two dummy-data `count` fields are JSON body fields and
  keep `z.coerce.number()`: a body carries a number, and a non-integer one would be told about
  digits. `filter[logValue]` on `GET /metric-logs` is a decimal read through `Number()`, so it
  still takes `"0x10"`; it is `type: number`, outside Z23, and left for its own issue.
- A digit string past 2^53 is refused with the digits message, once, rather than with two
  bounds messages for one field.

## Verification

- `__tests__/unit/lib/openapi-contract-polish.test.ts`: every operation behind the parsers
  documents 400, 413 and 415, `GET /admin/_ping` included; the probes document none of them; every
  operation documents 500; an operation's own 429 text survives; the description names the HTTPS 403.
- `__tests__/unit/scripts/openapi-checks.test.ts`: a document missing 413 or 400 on a bodyless
  operation, or 500 anywhere, is refused.
- `__tests__/unit/constants/query-integer.test.ts`: `"0x10"`, `"1e1"`, `" 5 "`, `""`, `"-1"`,
  `"1.5"`, `"+5"` and a repeated parameter are refused; the default applies when absent; the
  bounds keep their message.
- `__tests__/integration/api/metric.test.ts`: `GET /metrics?limit=0x10` (and `1e1`, `" 5 "`)
  answers 400 on `query.limit`.
