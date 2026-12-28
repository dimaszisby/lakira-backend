# ADR-0107 — The spec states what the API refuses, as a schema where it can and in its description where it cannot

- **Status:** Accepted
- **Date:** 2026-12-04
- **Related:**
  - issue #371 (Y22's rest, from the dated run of 2026-11-29; #363);
  - extends [ADR-0104](./adr-0104-what-the-spec-admits-the-api-accepts.md), which settled the
    stats range and the organization cursor the same way;
  - [ADR-0098](./adr-0098-credential-changes-ask-for-the-current-password.md), whose refusal of
    `password` and `email` on the profile the spec now states.
- **Origin:** the owner chose, in the plan for #371 on 2026-12-04, that the analytics routes keep
  answering 400 for a reversed or equal range, the spec states each refusal, and the contract hook
  keeps one named rewrite for each rule the spec cannot express. The rest was settled during the
  work and its review, below.

---

## Context

The spec admitted values the API refused with 400 on six operations:

- `PUT /auth/profile`;
- `POST /metric-settings` and `PUT /metric-settings/{id}`;
- `PATCH /metric-settings/{id}/display`;
- `GET /analytics/metrics/{metricId}` and `GET /analytics/dashboard`.

The contract hook (`tests/contract/hooks/seeded_ids.py`) rewrote those values out of its positive
cases, so the gate passed and could not see a wrong 400 on those fields. Turning the rewrites off
failed the gate on five of the six operations. The work and its review found three more defects of
the same kind, which the issue did not list:

- **`POST /metric-settings` answered 500 for a reversed pair with the time frame off.** The
  request schema checked the order only with the time frame on. The create stores the dates as
  sent, and the Sequelize model's own check threw.
- **A deadline later on the start's UTC day answered 500, or not, depending on the host's zone.**
  The columns are `DATEONLY`, and Sequelize formats a `Date` in the host's zone. Every check above
  the database compared instants; the model compared the stored days.
  - `startDate 00:00Z`, `deadlineDate 12:00Z` the same day answered 500 on a UTC host and 201 on a
    New York one.
  - A pair either side of UTC midnight answered 500 on Jakarta and New York hosts.
- **The analytics `start` and `end` admitted any RFC 3339 date-time** (`format: date-time`). The
  route runs zod's `datetime()`, which takes UTC with a `Z` only: `+07:00`, a lowercase `t`, or no
  seconds is a 400.

Some of these rules JSON Schema can state; others it cannot:

- **It can state:**
  - "with `timeFrameEnabled` true, both dates are required" (`if`/`then`, which OpenAPI 3.1
    allows);
  - "any key but these two" (`propertyNames`);
  - "trimmed, not empty, no control character inside", and "UTC with a `Z`" (a `pattern`).
- **It cannot state:**
  - a comparison between two values (`deadlineDate` after `startDate`, `end` after `start`);
  - a rule between two query parameters, which OpenAPI does not relate;
  - a set that follows the runtime, such as the IANA zones Node's ICU knows. An enum of those would
    make the drift gate flap between Node versions.

## Decision

For a value the spec admits and the API refuses, in this order:

1. **The API accepts it,** where accepting has a meaning, as ADR-0104 decision 1 did for an empty
   stats range. For the analytics ranges the owner chose not to: the routes keep answering 400.
2. **The spec states the refusal as a schema, where JSON Schema can.** The generator then never
   produces the value, and a validator generated from the spec refuses it too. A pattern the
   contract run reads is spelled for Python's `re` as well as JavaScript's: no `\d`, `\s` or `\S`,
   whose sets differ between the two.
3. **Otherwise the spec states the refusal in the description,** in the validator's terms and
   naming the 400. The contract hook keeps exactly one rewrite for it, commented with
   `ADR-0107, #371`.
4. **A rewrite that only feeds seeded data stays,** commented as data: an id, the contract user's
   own name, a metric with no settings yet. Every other rewrite on these operations goes.
5. **A 500 found on the way is a refusal the API did not state.** The route refuses the value
   with 400, naming the field, by the same rule the database applies.

Applied to #371:

| Operation                                            | Stated as a schema                                                                                        | Stated in prose, one hook rewrite                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `PUT /auth/profile`                                  | `propertyNames` refuses `password` and `email`; the body stays open                                       | —                                                                       |
| `POST /metric-settings`, `PUT /metric-settings/{id}` | `if`/`then` (and `else` on the update) for the dates, and an `if`/`then` for the update's alert threshold | `deadlineDate` on a later UTC day than `startDate`                      |
| `PATCH …/display`                                    | each text field's `pattern`: trimmed whitespace at the ends, no control character inside, not empty       | —                                                                       |
| both analytics routes                                | `start` and `end`: zod's own `datetime()` pattern                                                         | `start`/`end` paired and ordered; `last` alone; bucket limit; IANA `tz` |

**The dates are days.** A time frame's `startDate` and `deadlineDate` are stored as the UTC
calendar day of the date sent:

- `deadlineIsAfterStart` (`metric-settings/domain/time-frame.ts`) compares those days, for the
  request schemas and the entity alike.
- The model's setters store the UTC day, so the database's check and the stored value no longer
  depend on the host's zone.
- On a UTC host the stored day is the one stored before. Nothing in the repository pins the
  host's zone (`TZ`), so on any other host it was the local day.

**The profile body stays open,** as the route is: it refuses `password` and `email` and drops any
other key. `propertyNames: { not: { enum: [...] } }` says exactly that. The two shapes tried before
it, `not: {}` on the two properties and `additionalProperties: false`, are below.

## Options considered

- **A reversed or equal analytics range answers 200 with an empty series,** as ADR-0104 did for
  stats. The owner rejected it. The pairing and `last` rules need prose and a rewrite on these
  same parameters anyway. And the dashboard would answer an empty requested range with its
  fallback range, so a reversed range would show data.
- **The analytics routes accept an offset** (`datetime({ offset: true })`). Not taken here: the
  bucket labels and the echoed range are written in UTC (ADR-0062), and an offset there is a
  change to the API, which the owner's decision for these routes did not make.
- **Forbid `password` and `email` as properties (`not: {}`).** Rejected after the run: the
  coverage phase produced no case for the operation.
- **Close the profile body (`additionalProperties: false`).** Rejected in review. It would refuse
  what the API accepts, so a client validating against the spec would refuse a body the API takes.
- **Each conditional as its own `allOf` entry.** Rejected after the run: Schemathesis 4.4.4's
  coverage phase re-canonicalises an `allOf` of more than one schema. With an `if` in it, it
  recursed until Hypothesis aborted the worker thread, and the run exited 0 having skipped
  operations. The date rules chain through `else`, and the alert rule sits alone in `allOf`.
- **Compare instants and leave the model as it is.** Rejected: the stored day, and so the 500,
  would still follow the host's zone.
- **An enum of IANA zones for `tz`.** Rejected: the list follows Node's ICU, so the generated spec
  would differ between Node 24 and 26.
- **A JSON Schema validator in the unit suite, to check the spec against the Zod schemas
  wholesale.** Rejected for this issue: it is a new dependency, with its own security delta and
  review. The unit test asks each route's own validator the questions the spec's rules answer,
  and the contract run covers the rest.

## Consequences

- **The gate now sees a wrong 400 on these operations.** Three breaks the spec admits, all on
  fields the old hook overwrote, fail the run; with the old hook, all three passed. These were:
  - a create refusing `priority` over 500;
  - an update refusing a threshold with alerts off;
  - an analytics request refusing the default window.
- **The contract run fails when a Schemathesis worker thread dies** (`run-local.js`). Until now
  that skipped operations and exited 0. `run-staging.js` has its own runner and no such check.
- **Three requests that answered 500 answer 400:**
  - a reversed or equal pair with the time frame off on create;
  - a deadline on the start's UTC day, on create and update;
  - on a host outside UTC, a pair either side of UTC midnight, which is accepted now.
- **A client sees new spec rules:**
  - the settings bodies' `if`/`then`;
  - the profile's `propertyNames`;
  - the UTC pattern on the analytics range;
  - the display pattern.

  A type generator ignores them. A validator generated from the spec enforces them, as the API
  does.

- **`?bucket=1h` with no range is still refused,** since the 30d default is 722 hourly buckets. The
  `last` description says so. Accepting it would be a change of the default, not of the spec.
- **What the hook still decides on these operations:**
  - four prose rules;
  - the profile's `username` and `isPublicProfile`, pinned as data, so a rule on those two fields
    is not exercised by the contract run.

  A change to a prose rule changes the hook's comment and the description together.

## Enforcement

- **`__tests__/unit/openapi-request-rules.test.ts`, against the route's own validator:**
  - the profile's `propertyNames`;
  - the display pattern, on every BMP code point alone, inside text and at both ends;
  - the settings day rule, on create and update;
  - the analytics date-time pattern, against the route's validator.
- **The same file, against the spec's shape:**
  - the settings conditionals;
  - no `allOf` of more than one schema holding an `if`;
  - each analytics description naming its rules;
  - each prose-rule rewrite in the hook naming this record.
- **`__tests__/integration/api/metric-settings.test.ts`:**
  - a reversed or equal pair with the time frame off is a 400;
  - a deadline on the start's UTC day is a 400, on create and update;
  - each date is stored as its UTC day.

  It passes with the host at UTC, Asia/Jakarta and America/New_York.

- **The same file, added 2026-12-24 (#390 Q21):** no pattern in the spec uses `\s`, `\S`, `\d`, `\w` or
  their relatives, so decision 2 holds for every operation and not only the display pattern. The six search
  parameters still used `\S`. Each now asks for one character that trimming keeps, and is checked against its
  route on every BMP code point.

- **One more prose rule, added 2026-12-24 (#391 Q42):** on `PUT /metric-settings/{id}`, a goal or alert value sent
  without its flag is judged by the stored flag ([ADR-0133](./adr-0133-metric-settings-are-judged-as-stored.md)). Its
  one rewrite is `_pair_settings_flags`.

- **Four filters and three text fields, added 2026-12-28 (#543, #544).** Each is a refusal decision 2 has the spec
  state, and `openapi-request-rules.test.ts` compares each with its route:
  - the `filter` of the four metric lists is closed (`additionalProperties: false`), since the routes refuse a filter
    they do not know;
  - a metric's `name` and `defaultUnit` and a category's `name` ask for one character that trimming keeps. The
    display pattern does not fit them: it takes a tab at either end, and these routes refuse one anywhere.

  The contract run had not seen the filters, because the hook made the tool take 459 of 1,735 requests for invalid
  ones, and then any refusal passes. The hook now changes a query in place, and `require_a_judged_answer` fails the
  run on any request that would not count. It excepts the body of `PUT /metric-settings/{id}`, where the tool ignores
  the `if` rules above and makes bodies the spec refuses.

- **`npm run contract:local:gate`** exits 0 with 1544 cases on 45 operations, in all three phases.

## Links

- `src/lib/openapi/openapi-schemas.ts`:
  - `UpdateUserRequestSchema`;
  - `CREATE_SETTINGS_RULES` and `UPDATE_SETTINGS_RULES`;
  - `NOT_BLANK_TEXT_PATTERN` and `UTC_DATETIME_PATTERN`;
  - the analytics query parameters.
- `src/features/public/metric-settings/domain/time-frame.ts`; its request schemas, entity and
  model
- `tests/contract/hooks/seeded_ids.py`, `tests/contract/schemathesis/scripts/run-local.js`
- Audit: `docs/internal/audits/saas-readiness/audit-2026-11-29.md` § 4.2 and § 8 (Y22)
