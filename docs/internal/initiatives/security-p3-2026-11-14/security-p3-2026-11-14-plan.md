# Security P3 findings of the 2026-11-14 audit — Plan

- **Status:** Approved (by the owner, 2026-12-09)
- **Appetite:** 3 days — past that, cut scope rather than extend
- **Date:** 2026-12-09

## Context and goals

The security grader of the dated run of 2026-11-14 found twelve P3 items (#317). Each is latent,
bounded, or polish, and none gates the verdict; the runs of 2026-11-29 and 2026-12-04 restate
every one but the `SECURITY.md` line, most as open-unchanged, so they also sit in #373 and #389.
A read of `dev` at `1cf98df` on 2026-12-09 found all twelve open, Y5 and Y10 in part. When this
lands, three reproduced 500s answer 4xx, two timing differences close, the logs carry no raw
client address and no bare error message, and Sentry's remaining text gaps close.

## Acceptance criteria

The ids are the audit's. Each threads to the checklist, the tests and its pull request.

- **AC-Y5** — the attempt counter's first `INCR` always leaves a key with an expiry: the expiry is
  set before the count, in one step. _Why:_ a lost `EXPIRE` left counts that never aged out.
- **AC-Y8** — a refresh cookie that is not a string (`j:{}`) answers 401 on refresh, and logout
  does not pass it on. _Why:_ reproduced 500.
- **AC-Y9** — login does a bcrypt comparison for an unknown address too, and forgot-password
  answers before any work that depends on the address. _Why:_ both answered faster for an unknown
  address.
- **AC-Y10** — an email is at most 254 characters and a new password at most 72 bytes; an
  over-long value answers 400. Login takes any length. _Why:_ a long email answered 500, and
  bcrypt silently ignores a password past 72 bytes.
- **AC-Y12** — a hand-made cursor on `/metrics`, `/metric-logs`, `/metric-categories` and
  `/metric-settings` is decoded and checked in the schema and answers 400. _Why:_ reproduced 500
  (Y12, Y21, Q20).
- **AC-Y3** — one rule decides how a client is named in a log line: the limiter's key, as a field,
  never the user agent; the reuse-detected line and every limiter line follow it. _Why:_ raw
  addresses and user agents were logged.
- **AC-Y4** — `src/shared/cache/logging.ts`, `RabbitMQConnection.ts` and both mail senders pass the
  error to the logger, not its message; `architecture.test.ts` catches the idiom. _Why:_ a message
  string bypasses the logger's masking (ADR-0059).
- **AC-Y1** — a database span that is its own segment does not send its statement as
  `sentry.segment.name`; the SDK test uses a statement value that is not an email address.
- **AC-Y2** — the request body, `extra` and `contexts` are cleaned by `scrubText` as well as by key;
  `beforeSendMetric` is set.
- **AC-X13** — `server_name` is masked when it embeds an address in any shape
  (`ip-10-0-0-5.internal`).
- **AC-X1** — `DB_SSL_REJECT_UNAUTHORIZED=FALSE` is read the same by the app and by the migration
  config.
- **AC-CORS** — `SECURITY.md` no longer lists exact-spelling CORS origins as a known gap.

## Open questions

- None. The four forks are settled in `decisions.md` D-01 to D-04.

## Out of scope

- Anything #317 does not list, such as Q2 (`POST /auth/change-email` answering 409 for a registered
  address) and the P3 issues of later runs (#373, #389), beyond the rows they share with #317.
- Trimming or migrating stored data: every cap refuses new values only.

## Decisions expected

All taken in the plan: D-01 delivery, D-02 the client in a log line, D-03 equal timing, D-04 the
credential limits.

## Phases

1. **PR 1, auth inputs and timing:** Y5, Y8, Y9, Y10; carries this kit; ADR for D-03 and D-04.
2. **PR 2, list cursors:** Y12 (and Y21); one codec per list, checked in the schema; an ADR.
3. **PR 3, the client and errors in logs:** Y3, Y4 (and X3's rest).
4. **PR 4, Sentry and config:** Y1, Y2, X13, X1, the `SECURITY.md` line; says `Closes #317`.

Each pull request is written test-first, gated, reviewed, and handed over before the next starts.

## Risks and trade-offs

- Forgot-password answering before its work means a failure there reaches only the log, never the
  client. Accepted: the answer was already the same text for every address.
- A dummy bcrypt comparison costs an unknown-address login the same CPU as a known one.

## Rollback

No migrations. Each pull request reverts on its own; the caps refuse new values only, so nothing
stored becomes unreadable.

## Security and data

Every phase touches what is logged or what a client can learn about an account; each pull request
gets the `security-reviewer`, but PR 2, which gets the `code-reviewer`.

## References

- `docs/internal/audits/saas-readiness/audit-2026-11-14.md` § 4 and § 6
- `audit-2026-11-29.md` § 6, `audit-2026-12-04.md` § 6
