# Database schema

PostgreSQL. Managed by Sequelize migrations in `src/migrations/`.

**As of migration `20261223000001-email-changes-carry-password-version.cjs` (34 applied).**
Verified by introspecting a migrated database (re-checked 2026-09-24; `email_change_tokens` and the
count on 2026-12-23), not by reading migration files.

All timestamps are `timestamptz`. `created_at` / `updated_at` default to `now()`.
Tables with `deleted_at` are Sequelize-paranoid (soft delete).

> Regenerate the ground truth for this document with:
>
> ```bash
> docker compose up -d db && npm run db:migrate:test
> docker compose exec db psql -U lakira_user -d lakira_test_db -c '\d+ <table>'
> ```

---

## Tenancy model

`organizations` is the unit of isolation. Every domain table carries a
`organization_id uuid NOT NULL`, and `memberships` joins users to organizations with a role.
A user may belong to several organizations with a different role in each — which is why role
lives on the join, not on `users`.

```
users ──< memberships >── organizations
                              │
                              ├──< metrics ──< metric_logs
                              │        └─────< metric_settings
                              ├──< metric_categories
                              └──< organization_invites
```

---

## Identity & access

### `users`

| Column                      | Type         | Null | Default              | Notes                                     |
| --------------------------- | ------------ | ---- | -------------------- | ----------------------------------------- |
| `id`                        | uuid         | no   | `uuid_generate_v4()` | PK                                        |
| `username`                  | varchar(255) | no   |                      | unique                                    |
| `email`                     | varchar(255) | no   |                      | unique                                    |
| `password`                  | varchar(255) | no   |                      | bcrypt hash                               |
| `is_public_profile`         | boolean      | no   | `true`               |                                           |
| `email_verified_at`         | timestamptz  | yes  |                      | null until verified                       |
| `password_version`          | integer      | no   | `0`                  | bumped by every password write (ADR-0109) |
| `created_at` / `updated_at` | timestamptz  | no   | `now()`              |                                           |
| `deleted_at`                | timestamptz  | yes  |                      | soft delete                               |

There is **no `role` column** — it was dropped in `20260516000001`. Roles live on `memberships`.

### `organizations`

| Column                      | Type         | Null | Default             | Notes           |
| --------------------------- | ------------ | ---- | ------------------- | --------------- |
| `id`                        | uuid         | no   | `gen_random_uuid()` | PK              |
| `name`                      | varchar(100) | no   |                     |                 |
| `slug`                      | varchar(100) | no   |                     | unique; indexed |
| `created_at` / `updated_at` | timestamptz  | no   | `now()`             |                 |
| `deleted_at`                | timestamptz  | yes  |                     | soft delete     |

### `memberships`

| Column                      | Type        | Null | Default             | Notes                          |
| --------------------------- | ----------- | ---- | ------------------- | ------------------------------ |
| `id`                        | uuid        | no   | `gen_random_uuid()` | PK                             |
| `user_id`                   | uuid        | no   |                     | → `users` **CASCADE**          |
| `organization_id`           | uuid        | no   |                     | → `organizations` **CASCADE**  |
| `role`                      | varchar(20) | no   |                     | `owner` \| `admin` \| `member` |
| `status`                    | varchar(20) | no   | `'active'`          |                                |
| `joined_at`                 | timestamptz | no   | `now()`             |                                |
| `created_at` / `updated_at` | timestamptz | no   | `now()`             |                                |

Unique on `(user_id, organization_id)` — one membership per user per organization.

### `organization_invites`

| Column                     | Type         | Null | Default             | Notes                                                                                                |
| -------------------------- | ------------ | ---- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| `id`                       | uuid         | no   | `gen_random_uuid()` | PK                                                                                                   |
| `organization_id`          | uuid         | no   |                     | → `organizations` **CASCADE**                                                                        |
| `email`                    | varchar(255) | no   |                     | invitee; one unaccepted invite per organization and email, case-insensitive (ADR-0064)               |
| `role`                     | varchar(20)  | no   |                     | role granted on accept                                                                               |
| `token_hash`               | char(64)     | no   |                     | unique; SHA-256 of the raw token                                                                     |
| `expires_at`               | timestamptz  | no   |                     |                                                                                                      |
| `accepted_at`              | timestamptz  | yes  |                     | null while pending                                                                                   |
| `invited_by_user_id`       | uuid         | yes  |                     | → `users` **SET NULL**; the sender. Null on an invite from before ADR-0144, which cannot be accepted |
| `inviter_password_version` | integer      | yes  |                     | the version of the password the sender's session was opened with (ADR-0144)                          |

---

## Tokens

All four token tables store **only a SHA-256 hash**. The raw token exists in the delivery
email and nowhere else, so a database compromise does not yield usable tokens.

### `refresh_tokens`

| Column             | Type         | Null | Default | Notes                                                            |
| ------------------ | ------------ | ---- | ------- | ---------------------------------------------------------------- |
| `id`               | uuid         | no   |         | PK                                                               |
| `user_id`          | uuid         | no   |         | → `users` **CASCADE**                                            |
| `family_id`        | uuid         | no   |         | rotation family; indexed                                         |
| `token_hash`       | varchar(64)  | no   |         | unique                                                           |
| `issued_at`        | timestamptz  | no   | `now()` |                                                                  |
| `expires_at`       | timestamptz  | no   |         |                                                                  |
| `revoked_at`       | timestamptz  | yes  |         |                                                                  |
| `replaced_by_id`   | uuid         | yes  |         | → `refresh_tokens` SET NULL                                      |
| `user_agent`       | varchar(512) | yes  |         |                                                                  |
| `ip`               | varchar(45)  | yes  |         | fits IPv6                                                        |
| `organization_id`  | uuid         | yes  |         | → `organizations` SET NULL                                       |
| `password_version` | integer      | no   | `0`     | the user's when issued; a refresh refuses a stale one (ADR-0109) |

`family_id` + `replaced_by_id` implement rotation with reuse detection: presenting an already
replaced token means the family is compromised and the whole family is revoked.

### `password_reset_tokens` · `email_verification_tokens`

Same shape: `id`, `user_id` (**CASCADE**), `token_hash` (unique), `expires_at`, `used_at`,
timestamps. Both are indexed on `(user_id, used_at)` for the "is there a live token" lookup.
`password_reset_tokens.token_hash` is `varchar(64)`; `email_verification_tokens.token_hash` is
`char(64)` — a cosmetic inconsistency, both hold the same hex digest.

### `email_change_tokens`

A pending email change (ADR-0099). The account's address changes only when the link sent to
`new_email` is confirmed.

| Column             | Type         | Null | Default              | Notes                                                                                   |
| ------------------ | ------------ | ---- | -------------------- | --------------------------------------------------------------------------------------- |
| `id`               | uuid         | no   | `uuid_generate_v4()` | PK                                                                                      |
| `user_id`          | uuid         | no   |                      | → `users` **CASCADE**; one pending row per user (see below)                             |
| `new_email`        | varchar(255) | no   |                      | where the confirmation link goes                                                        |
| `old_email`        | varchar(255) | no   |                      | where the notice goes, even after a confirmation                                        |
| `token_hash`       | varchar(64)  | yes  |                      | unique; null until the job mints the token                                              |
| `expires_at`       | timestamptz  | no   |                      | 24 h after the request                                                                  |
| `used_at`          | timestamptz  | yes  |                      | set when confirmed, or superseded by a later request, a password change or a reset      |
| `password_version` | integer      | no   | `0`                  | the user's when the change was asked for; a confirmation refuses a stale one (ADR-0125) |

Indexed on `(user_id, used_at)`, and `uq_email_change_tokens_pending_user` is a unique index on
`user_id` where `used_at` is null: of two racing requests, the second answers 409.

---

## Domain

### `metrics`

| Column               | Type         | Null | Default              | Notes                                                                              |
| -------------------- | ------------ | ---- | -------------------- | ---------------------------------------------------------------------------------- |
| `id`                 | uuid         | no   | `uuid_generate_v4()` | PK                                                                                 |
| `user_id`            | uuid         | no   |                      | → `users` **CASCADE**                                                              |
| `organization_id`    | uuid         | no   |                      | → `organizations` **RESTRICT**                                                     |
| `category_id`        | uuid         | yes  |                      | → `metric_categories` SET NULL; a category's soft delete empties it too (ADR-0158) |
| `original_metric_id` | uuid         | yes  |                      | → `metrics` SET NULL (public-metric copies)                                        |
| `name`               | varchar(255) | no   |                      |                                                                                    |
| `description`        | text         | yes  |                      |                                                                                    |
| `default_unit`       | varchar(255) | no   |                      |                                                                                    |
| `is_public`          | boolean      | no   | `true`               |                                                                                    |
| `deleted_at`         | timestamptz  | yes  |                      | soft delete                                                                        |

Unique on `(organization_id, user_id, lower(name)) WHERE deleted_at IS NULL`
(`uq_metrics_org_user_name`) — names are case-insensitively unique per user within an
organization, and a soft-deleted metric frees its name (ADR-0106).

### `metric_categories`

`id`, `user_id` (**CASCADE**), `organization_id` (**RESTRICT**), `name` varchar(255),
`color` varchar(255) default `'#E897A3'`, `icon` varchar(255) default `'📁'`, `deleted_at`.

Unique on `(organization_id, user_id, lower(name)) WHERE deleted_at IS NULL`
(`uq_metric_categories_org_user_name`, ADR-0106).
Also carries a trigram GIN index on `name` for fuzzy search.

### `metric_logs`

| Column            | Type                    | Null | Default              | Notes                          |
| ----------------- | ----------------------- | ---- | -------------------- | ------------------------------ |
| `id`              | uuid                    | no   | `uuid_generate_v4()` | PK                             |
| `metric_id`       | uuid                    | no   |                      | → `metrics` **CASCADE**        |
| `organization_id` | uuid                    | no   |                      | → `organizations` **RESTRICT** |
| `log_value`       | double precision        | no   |                      |                                |
| `type`            | `enum_metric_logs_type` | no   | `'manual'`           | `manual` \| `automatic`        |
| `logged_at`       | timestamptz             | no   | `now()`              |                                |

Unique on `(metric_id, logged_at)` — one reading per metric per instant.
Indexed for time-series reads, including a BRIN index on `logged_at`.

### `metric_settings`

One row per metric (unique on `metric_id`, → `metrics` **CASCADE**). Goal, time-frame, alert,
and display configuration:

| Column                         | Type                             | Null | Default                                                                      |
| ------------------------------ | -------------------------------- | ---- | ---------------------------------------------------------------------------- |
| `goal_enabled`                 | boolean                          | no   | `false`                                                                      |
| `goal_type`                    | `enum_metric_settings_goal_type` | yes  | `cumulative` \| `incremental`                                                |
| `goal_value`                   | double precision                 | yes  |                                                                              |
| `time_frame_enabled`           | boolean                          | no   | `false`                                                                      |
| `start_date` / `deadline_date` | date                             | yes  |                                                                              |
| `alert_enabled`                | boolean                          | no   | `false`                                                                      |
| `alert_thresholds`             | integer                          | yes  | `80`                                                                         |
| `is_achieved` / `is_active`    | boolean                          | no   | `false` / `true`                                                             |
| `display_options`              | jsonb                            | no   | `{"color":"#E897A3","priority":1,"chartType":"line","showOnDashboard":true}` |

`display_options` holds a `chartType` and a `color` of at most 64 characters each
(`chk_metric_settings_display_text_length`, ADR-0143). `is_achieved` is true only while goals are on, and
goes back to false when the goal's type, value or dates change (ADR-0159).

---

## System

### `processed_messages`

RabbitMQ idempotency ledger. **PK** (`message_id` varchar(36), `queue` varchar(255)): a message
is processed once per queue it reaches (ADR-0073). `processed_at` timestamptz, indexed
(`processed_messages_processed_at_idx`), `organization_id` uuid nullable (→ `organizations` SET
NULL, so a deleted organization cannot break message replay). `completed_at` timestamptz nullable,
default `NOW()`: null while an email job that committed its record is still sending, set once the
email has gone out (ADR-0108).

### `SequelizeMeta`

Migration bookkeeping. Do not modify by hand.

---

## Delete behaviour

Deleting a **user** cascades to their memberships, tokens, metrics, and categories. An invite they sent
keeps its row and loses its sender.

Deleting an **organization** is deliberately hard:

| Referencing table                                                | On delete    | Rationale                                                                                                                                                     |
| ---------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metrics`, `metric_logs`, `metric_settings`, `metric_categories` | **RESTRICT** | Domain data is meaningless without its org, and a single mistake must not erase a paying customer's history. Hard-deleting an org requires an explicit purge. |
| `memberships`, `organization_invites`                            | **CASCADE**  | Bookkeeping with no standalone value.                                                                                                                         |
| `refresh_tokens`, `processed_messages`                           | **SET NULL** | Must survive so sessions and message replay do not break.                                                                                                     |

Full rationale: [ADR-0029](../explanation/decisions/adr-0029-fk-cascade-behaviour-on-organization-id.md)
(originally ADR-001 in the multi-tenancy kit).

---

## Known schema defects

None open. The two found while writing this page — duplicate `organization_id` foreign keys on
the four metric tables, and the orphaned `enum_users_role` / `enum_metric_log_type` types — were
removed by `20260816000001-drop-duplicate-org-fks-and-orphan-enums.cjs`, and introspection on
2026-09-24 confirms one foreign key per table and only `enum_metric_logs_type` and
`enum_metric_settings_goal_type` remaining.
