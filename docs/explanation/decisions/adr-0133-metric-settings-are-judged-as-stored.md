# ADR-0133 — Metric settings are judged as they will be stored

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:** issue #391 (finding Q42 of the audit run of 2026-12-04);
  [ADR-0107](./adr-0107-the-spec-states-what-it-refuses.md), whose decision 3 the contract hook follows here;
  [ADR-0132](./adr-0132-a-settings-update-keeps-the-display-options-it-is-not-sent.md), on the same partial update
- **Origin:** the owner chose, on 2026-12-24, that a value sent for something that is off is refused with 400, and
  approved the rest in the plan for #391

> **Status note (2026-12-25).** The user model's hooks, the exception of decision 2, no longer change anything (#437 J48).
> They hashed a password that reached the model unhashed, at a cost of their own, which hid the mistake. They now refuse a
> value that is not a bcrypt hash, without quoting it. Only `PasswordHasher` hashes.

---

## Context

A metric's settings hold three groups: a goal, a time frame and an alert. Each has a flag (`goalEnabled`) and the
values it governs (`goalType`, `goalValue`). A row where the two disagree means nothing: a goal value while goals are
off, or a goal that is on and has no value.

`MetricSettings.updateDetails` checked a group only when the request sent its flag. `PUT /metric-settings/{id}` is a
partial update, so a request could leave the flag out and store either contradiction with a 200:

- `{"goalValue": 5}` with goals off stored the value;
- `{"goalValue": null}` with goals on left a goal with no value;
- `{"alertThresholds": 50}` with alerts off stored the threshold.

A create did not go through the entity at all. A plain `POST /metric-settings` stored an alert threshold of 80 with
alerts off, because the request schema fills it in.

The Sequelize model had a `beforeUpdate` hook meant to clear such values. It never ran, since the repository updates
rows in bulk, and it disagreed with the entity: turning goals off would have cleared the time frame's dates too.

## Decision

The entity judges each group as the row will hold it, not by the fields one request sends.

| The update sends                | Result                                                                      |
| ------------------------------- | --------------------------------------------------------------------------- |
| The flag, `false`               | The group's values are cleared, whatever is sent with it                    |
| The flag, `true`                | Its values must come in the same request; stored ones do not stand in       |
| A value, no flag, the group on  | Stored; a null, or a group still missing a value, is refused with 400       |
| A value, no flag, the group off | Refused with 400, naming the field and the flag to send; a null is accepted |
| A date, no flag                 | Turns the time frame on, so both dates are required                         |
| Nothing of the group            | The group is left as it is                                                  |

1. **A create goes through the entity too** (`MetricSettings.forCreate`). A group that is off is stored empty. A create
   is never refused for a value whose flag is off, since the request schema itself fills in the threshold.
2. **The rules live in the entity alone.** The model's hook is removed, and a test allows lifecycle hooks on the user
   model only.
3. **Existing rows are not migrated.** The next update that touches a contradictory group corrects or refuses it. One
   that does not touch it still succeeds.

## Options considered

- **Accept the value and ignore it, or turn the group on.** The first answers 200 for a change that did not happen. The
  second turns on a goal the user turned off, because one field was sent. Dates already work the second way, and keep
  doing so, as clients may rely on it.
- **Require every flag on every update.** Rejected: it refuses partial updates the API accepts today, such as a new
  goal value while goals are on.
- **Migrate the old rows.** Rejected: nothing reads a value whose flag is off, and a goal that is on without a value
  can't be completed by a migration, which does not know the value.

## Consequences

- A client that sends a goal or alert value without its flag, for a group that is off, now gets a 400 that says which
  flag to send. The frontend's settings form always sends all three flags, so it is not affected.
- A created row no longer holds a threshold while alerts are off, so the response shows `alertThresholds: null` there.
- The rule depends on the stored row, which a schema can't state. The operations' descriptions state it, and the
  contract hook sends such a value with the flag it fits (`_pair_settings_flags`).

## Enforcement

- `__tests__/integration/api/metric-settings.test.ts`, "a flag and the values it governs": each row of the table, and
  that a refused update leaves the row as it was.
- `__tests__/unit/features/metric-settings/domain/MetricSettings.test.ts`: the same rules on the entity, with rows
  that already hold a contradiction.
- `__tests__/unit/openapi-request-rules.test.ts`: the descriptions state the rule, and the hook's rewrite names this
  record.
- `__tests__/unit/architecture.test.ts`: lifecycle hooks on the user model only.
