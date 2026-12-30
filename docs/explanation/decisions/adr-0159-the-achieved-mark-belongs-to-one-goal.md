# ADR-0159 — The achieved mark belongs to one goal

- **Status:** Accepted
- **Date:** 2026-12-30
- **Related:** [ADR-0133](./adr-0133-metric-settings-are-judged-as-stored.md), whose refusal of a value for a goal that is
  off this follows; [ADR-0157](./adr-0157-an-edit-locks-the-row-it-changes.md)
- **Origin:** issue #550, finding L43 of the audit run of 2026-12-28; the owner chose decisions 1 and 2 on 2026-12-30

---

## Context

`PATCH /metric-settings/{id}/achieve` set `isAchieved` whatever the row held, and nothing ever unset it. So a metric with goals off
could be "achieved", and a goal of 100 raised to 200 stayed achieved.

Nothing compares the logs with the goal, and no screen of the frontend shows the mark or sets it yet.

## Decision

1. **A person sets the mark; the app does not work it out.** It means "I reached this goal".
2. **A goal is its type, its value and its dates.** An update that changes one of them makes it another goal, and `isAchieved` goes back
   to false. A cumulative goal is a total over its time frame, so 100 km in February is not the 100 km of January. Turning the time
   frame on or off changes the dates.
3. **There is no mark without a goal.** Turning goals off unsets it, and marking while they are off is refused with 400.
4. **The same goal sent again keeps its mark.** The frontend's form sends every field each time. Dates are compared by their UTC day,
   which is what the columns hold.

## Options considered

- **Count the type and the value only.** Rejected by the owner: a goal that repeats each month would keep last month's mark.
- **Keep the mark until the person takes it off.** Rejected: a raised goal would show as achieved until then, and it needs a new
  operation.
- **Work it out from the logs.** Left for a task of its own: it needs rules for a log that is edited or deleted, and for a goal without
  a time frame.
- **Accept the mark while goals are off, and store nothing.** Rejected: a 200 for a change that did not happen, as in ADR-0133.

## Consequences

- Correcting a deadline by a day also unsets the mark, and the person sets it again.
- There is no way to take a mark off on its own. Turning goals off and on does it.
- Rows that hold a mark with goals off are not migrated: their next settings update unsets it.
- The rule depends on the stored row, which a schema can't state. The operations' descriptions state it, and the contract hook marks a
  goal that is on.

## Enforcement

- `__tests__/unit/features/metric-settings/domain/MetricSettings.test.ts`, "the mark of an achieved goal": each change, and each update
  that keeps it.
- `__tests__/integration/api/metric-settings.test.ts`, the same name: the refusal, and that it stores nothing.
- `__tests__/unit/openapi-request-rules.test.ts`: the description states the refusal, and the hook names this record.
