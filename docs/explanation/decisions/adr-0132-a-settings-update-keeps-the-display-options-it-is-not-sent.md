# ADR-0132 — A settings update keeps the display options it is not sent

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:** issue #390 (finding Q24 of the audit run of 2026-12-04). Replaces the consequence of kit
  `zod-4-migration` D-05 that kept this behaviour
- **Origin:** the owner approved it on 2026-12-24, in the plan for #390

---

## Context

`PUT /metric-settings/{id}` is a partial update: a field left out keeps its value. `displayOptions` was the
exception. `{"displayOptions": {"priority": 5}}` set the priority, and put the color, the chart type and the
dashboard flag back to a new metric's defaults. The response was a 200 that showed the reset.

Two places did it:

- the request schema took each display option with the default a create gives it, so the use case could not tell a
  field that was sent from one that was not;
- behind it, `MetricSettings.updateDetails` turned a missing `showOnDashboard` into `false`. With only the schema
  fixed, the same request would have taken the metric off the dashboard.

`PATCH /metric-settings/{id}/display` already kept what it was not sent. The frontend's settings form sends all four
options, so no one lost any through it.

## Decision

1. **An update changes the display options it is sent, and keeps the others.** `zDisplayOptionsUpdate` has the rules
   of a create and no default, and `updateDetails` takes a partial set.
2. **An empty `displayOptions` is accepted and changes nothing.** It used to reset all four.
3. **A create still fills what it is not sent** with the defaults.

## Options considered

- **Require all four fields.** It would make the reset impossible, but it refuses a body the API accepts today, and
  makes one field of a partial update work unlike the rest.
- **Refuse an empty object,** as `PATCH …/display` does. Rejected for the same reason: it is a request accepted today,
  and it now does no harm.
- **Keep the reset and document it.** Rejected: a client that sends one field does not expect to lose three.

## Consequences

- The spec's update body loses its four `default` values and says that a field left out keeps its stored value. The
  frontend's contract check fails until it syncs. In the types it generates, the four fields become optional, so code
  that sends all of them still compiles.
- A client that relied on the reset must now send the defaults itself. None is known.

## Enforcement

- `__tests__/integration/api/metric-settings.test.ts`: each field sent alone, an empty object, and a create.
- The unit tests of the schema and of the entity fail separately, so neither cause can come back behind the other.
