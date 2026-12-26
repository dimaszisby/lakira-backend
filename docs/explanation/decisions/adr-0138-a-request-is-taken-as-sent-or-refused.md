# ADR-0138 — A request is taken as it was sent, or refused

- **Status:** Accepted
- **Date:** 2026-12-25
- **Related:** issue #423 (findings K22, K23, K24 and K27 of the dated run of 2026-12-16). Makes decision 3 of
  [ADR-0118](./adr-0118-spec-lists-pipeline-answers-and-integer-queries-take-digits.md) true over HTTP and replaces its
  exception for the dummy-data `count`. Completes [ADR-0082](./adr-0082-text-is-stored-as-sent-and-encoded-where-rendered.md),
  and removes row 12 of [ADR-0061](./adr-0061-a-request-is-counted-before-its-body-is-parsed.md)
- **Origin:** the plan for #423, approved by the owner on 2026-12-25, who chose decision 4

> **Status note (2026-12-25).** Decision 4 now holds for `PUT /metric-logs/{id}` too (#436 J23). That route documented a
> `metricId`, dropped it and answered 200, even for another metric. It may only name the log's own.

---

## Context

Four requests answered 200, 201 or 202 after being read as something they did not say:

- **K23.** `hpp()`, last in the global pipeline, replaced a repeated query parameter with its last value before validation.
  `limit=1&limit=2` was read as 2, though ADR-0118 says a repeated parameter is refused.
- **K22.** The dummy-data `count` of metrics and logs was `z.coerce.number()`, so `"0x10"` made 16 rows and `true` made 1.
  The spec says `integer`.
- **K24.** `include` on `GET /metrics/{id}` was split, trimmed and stripped of blanks, so `settings,` and `settings, logs`
  passed. The spec's pattern refuses both.
- **K27.** `PUT /metric-settings/{id}` took a `metricId`, documented it and ignored it, even when it named another metric.

## Decision

1. **`hpp` is removed, with nothing in its place.** A repeated parameter reaches the route's schema as the list it is, and the
   schema refuses it with a 400 that names the parameter. `limit[]=1` is refused the same way. No code but the validation
   middleware reads `req.query`, and `architecture.test.ts` fails on any that does.
2. **A dummy-data `count` is `z.number().int()`** on all three routes, as it was for categories.
3. **`include` is checked with the pattern the spec publishes**, from one constant.
4. **`metricId` on a settings update may only name the settings' own metric**, in either letter case. Any other is refused with
   400, and nothing is saved. A schema cannot state this, so the field's description does, and the contract hook sends the
   right one (ADR-0107).

## Options considered

- **Keep `hpp` and say in ADR-0118 that the last value wins.** Cheaper, but a client that sends a parameter twice has made a
  mistake, and would go on getting an answer to a question it did not ask.
- **Keep `hpp` and refuse what it set aside in `req.queryPolluted`.** That is a dependency kept to detect what the schemas
  already refuse. The rest of `hpp` guards form bodies, which this API does not parse.
- **Refuse `metricId` on an update altogether**, as the issue asks. The frontend's edit form sends it, always with the right
  value, so every settings edit would answer 400 until the frontend changed. What was wrong was ignoring it.

## Consequences

- A request that relied on any of the four now answers 400. That includes `"count": "5"`, a number sent as text. From reading
  its code, the frontend sends none of them.
- A route that wants a list in its query declares one in its schema. Before, `hpp` would have reduced it to one value.
- One production dependency fewer. Its own dependencies, `lodash` and `type-is`, stay for other packages.

## Verification

- `__tests__/integration/api/requests-match-the-spec.test.ts` takes every query parameter in the spec and sends it once, twice
  and as `name[]`: 200, then 400 and 400. A parameter added to the spec is covered with no change to the test. It covers the
  other three decisions too.
- `__tests__/unit/architecture.test.ts`: only the validation middleware reads the raw query.
