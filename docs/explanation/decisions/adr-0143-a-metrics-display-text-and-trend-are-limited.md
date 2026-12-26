# ADR-0143 — A metric's display text and its trend have a longest size

- **Status:** Accepted
- **Date:** 2026-12-26
- **Related:**
  - finding `SEC-20261226-001` of the security audit of 2026-12-26 (High, provisional), tracked as
    repository security advisory GHSA-87mp-p97v-v4wv rather than an issue
    (`docs/reference/issue-tracker.md`).
  - Follows [ADR-0110](./adr-0110-a-category-name-follows-one-rule-from-request-to-entity.md), which gave a category's
    name and colour their limits.
  - Keeps [ADR-0132](./adr-0132-a-settings-update-keeps-the-display-options-it-is-not-sent.md) and
    [ADR-0052](./adr-0052-ordered-queries-are-total.md).
- **Origin:** the owner approved the three limits in the plan for the advisory on 2026-12-26.

---

## Context

Every text the API stores has a longest size, except two: a metric's chart type and its colour. They
live in a JSON column, so no column type limited them either.

Two answers had more in them than they needed. The settings list took a search, `q`, repeated it in the
answer, and searched nothing. A metric's trend returned every log of its period.

## Decision

1. **A chart type and a colour are at most 64 characters,** counted in code points
   as sent (`METRIC_DISPLAY_TEXT_RULE`). A longer one is a 400 that names the field. The request schemas, the
   `MetricSettings` entity and a CHECK on the table each hold it.
2. **A longer value already stored goes back to its default,** `line` or `#E897A3`, in the migration that
   adds the CHECK.
3. **`GET /metric-settings` has no `q`.** Sending one is a 400, as for any parameter the list does not know.
4. **A trend is the newest 1,000 logs of its 30 days,** oldest first (`METRIC_TREND_RULE`).
5. **Every text field of a request body states its longest size.** `openapi-request-rules.test.ts` fails on
   one that does not. Passwords and link tokens are the exception: they are compared or hashed, never
   stored as sent.

## Options considered

- **A fixed list of chart types.** Rejected: the response would change for every client, and each new chart
  would need a backend release. The length is what was missing.
- **255, as a category's colour has.** Rejected: that figure is its column's size, not a need. A colour in
  any CSS form people write fits in 64.
- **The request schemas alone.** Rejected: the entity and the table are what other code writes through. The
  CHECK also covers the minutes between the migration and the new code.
- **Keep `q` and ignore it.** Rejected: an answer that repeats a search it did not do is wrong
  ([ADR-0138](./adr-0138-a-request-is-taken-as-sent-or-refused.md)).
- **Pages for the trend.** Rejected for now: nothing calls the route but tests, and 1,000 points is about 33
  a day.

## Consequences

- A client that sends `q` to the settings list gets a 400. lakira-frontend sends none.
- A metric with more than 1,000 logs in 30 days gets a shorter trend. The API document says so.
- Undoing the migration removes the CHECK. It cannot bring back a value that was reset.
- What the missing limit could cost a running server was not measured.
