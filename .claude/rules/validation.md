---
paths:
  - "src/**/*schema*.ts"
  - "src/constants/zod/**"
  - "src/shared/middleware/validation.ts"
  - "src/shared/utils/zod-error-formatter.ts"
---

# Validation — Zod Schemas

## Schema File Convention

Each feature's HTTP layer has a `schema.zod.ts` file defining request validation schemas.

## Reusable Base Rules (`src/constants/zod/zod-rules.ts`)

Atomic field validators use `z` prefix:

- `zUUID`, `zEmail`, `zPassword`, `zNewPassword`, `zUsername` — user fields. `zEmail` is at most
  254 characters and checks `EMAIL_RULE.pattern`, which holds the user model's own limits (ADR-0146);
  `zNewPassword`, for a password being set (register, change, reset), is at most 72
  bytes in UTF-8, bcrypt's limit, while `zPassword` (login, the current password) takes any length
  (`src/shared/constants/credential-rules.ts`, ADR-0111). `zUsername` is a handle, built from
  `USERNAME_RULE` (`src/shared/constants/username-rule.ts`), which the spec's request schemas use
  too. A profile save checks it in `UpdateProfile`, only when the name changes (ADR-0101)
- `zGuid(message)` — an id, put in lower case as Postgres returns it: ids are compared, and name cache
  entries, as text. `zUUID` and the other id rules are built from it, and `architecture.test.ts` fails on
  a request's id checked with `.guid()` or `.uuid()` (ADR-0146)
- `zMetricName`, `zMetricDescription`, `zMetricDefaultUnit` — metric fields
- `zMetricCategoryName`, `zMetricCategoryColor`, `zMetricCategoryIcon` — category fields. The
  name is built from `METRIC_CATEGORY_NAME_RULE`, which `MetricCategoryName` reads too (ADR-0110)
- `zGoalType`, `zGoalValue` — metric settings
- `zDisplayOptions`, `zDisplayOptionsUpdate` — a metric's display options. The chart type and the colour are
  at most 64 characters (`METRIC_DISPLAY_TEXT_RULE`), which the entity and a CHECK hold too. **Every text
  field of a request body states a longest size:** `openapi-request-rules.test.ts` fails on one that does
  not, passwords and link tokens aside (ADR-0143)
- `zPositiveFloat`, `zLogType` — metric log fields
- `zDateOptional`, `zISODateTime` — date/time. A date in a request uses
  `zISODateTime`, `zUTCDateTime` (`Z` only) or `zDateOptional` (a day too), which hold it to years 1
  to 9999 in UTC: Postgres has no year 0. Never `z.coerce.date()`, which reads `5` as 1970 (ADR-0137)
- `zQueryInteger({ min, max })` — an integer query parameter: digits only, then the bounds.
  Never `z.coerce.number()`, which reads `"0x10"` as 16 and `true` as 1: a JSON body field carries a
  number, so it is `z.number()` (ADR-0118, ADR-0138)
- `zQueryNumber({ min })` — a query parameter whose number need not be whole, written as JSON writes
  one (`1e-7` included). Test a filter with `!== undefined`, never for truth: `0` is a value (ADR-0136)
- A search text reaches `LIKE` only through `containsText`
  (`src/shared/infrastructure/persistence/contains-text.ts`), which escapes `%`, `_` and `\`

Composite request schemas use descriptive names (no `z` prefix):

- `createUserBody`, `updateMetricSchema`, `metricDetailQuery`

## Error Messages (`src/constants/zod/zod-messages.ts`)

All Zod error messages are centralized in `ZodMessages` object, organized by domain:

- `ZodMessages.common.*` — shared (UUID, date, cursor)
- `ZodMessages.user.*` — auth-related
- `ZodMessages.metricCategory.*` — category fields
- `ZodMessages.metric.*` — metric fields
- `ZodMessages.metricSettings.*` — settings fields
- `ZodMessages.metricLog.*` — log fields
- `ZodMessages.analytics.*` — chart ranges and time zones

Always reference `ZodMessages` instead of inline error strings: `architecture.test.ts` fails on a text
written in a schema, the spec's schemas in `src/lib/openapi/` included (#446). The exception is
`src/config/`: a startup error names the variable to fix, and reaches no client.

## Validation Middleware

`validate(schema)` from `src/shared/middleware/validation.ts`:

- Accepts a schema bag `{ body?, query?, params? }` or a single `ZodTypeAny`
- Parses input and attaches result to `req.validated`
- On failure: returns 400 with field-level errors via `formatZodIssues()`

The project is on zod 4 and answers in zod 3's words (ADR-0083):

- **Every parse passes `{ error: zod3Messages }`** (`src/shared/utils/zod3-messages.ts`):
  `validate`, `pickValidated` and `buildEnv` do. A new parse site that leaves it out answers in
  zod 4's wording. A message set in the schema still wins
- `formatZodIssues` names the fields of a union's closest object option rather than the union
  itself, and keeps only the type error of a field that failed its type
- **A default a transform follows is `.prefault(...)`**: zod 4's `.default` returns its value
  without parsing it. A `.default` inside `.optional()` still applies in zod 4, so an update
  schema takes the undefaulted object (`zDisplayOptionsUpdate`), never a defaulted one made optional
- A union that includes `z.undefined()` is not an optional key in zod 4; add `.optional()`

## OpenAPI Integration

- `extendZodWithOpenApi(z)` must be called before defining schemas
- Chain `.openapi({ format, pattern, example })` on Zod schemas for OpenAPI metadata
- A request UUID is `.guid()` (zod 3's check; zod 4's `.uuid()` follows RFC 9562), plus `.regex()`
  with the explicit pattern for OpenAPI 3.1, and `format: "uuid"` in `.openapi()`, which `.guid()`
  does not emit
- Generated spec: `docs/reference/api/lakira-backend-openapi.json`
