# Security P3 findings of the 2026-11-14 audit — Decisions Log

`D-NN` entries scoped to this kit. The item ids (Y1 to Y12, X1, X3, X13) are the audit's
(`audit-2026-11-14.md`).

---

## D-01 — Four pull requests, by area

- **Status:** Accepted (approved by the owner in the plan, 2026-12-09)
- **Date:** 2026-12-09

**Context.** Twelve items over about three days, touching auth, four list routes, logging and
Sentry. **Decision.** A standard kit and four pull requests: auth inputs and timing; list cursors;
the client and errors in logs; Sentry and config. The last says `Closes #317`. **Options
considered.** One pull request: one review of some thirty files. No kit: the work is past two
days. **Consequences.** #317 stays open until the fourth merges.

## D-02 — A log line names a client only by the limiter's key

- **Status:** Accepted (approved by the owner in the plan, 2026-12-09)
- **Date:** 2026-12-09

**Context.** Y3: the refresh-reuse line logs the raw address and the user agent, and twelve limiter
lines put the raw address in the message text, where no key-based masking reaches it.
**Decision.** One helper names the client as `clientIpKey` gives it (IPv4 whole, IPv6 by its /64,
ADR-0063), in a field, never in the message; no line logs a user agent. **Options considered.** No
address at all: an anonymous flood could not be traced from the log. **Consequences.** An IPv6
client is named by its network, as the limiter already counts it.

## D-03 — Equal timing for a known and an unknown address

- **Status:** Accepted (approved by the owner in the plan, 2026-12-09)
- **Date:** 2026-12-09

**Context.** Y9: login returns at once for an unknown address and runs bcrypt for a known one;
forgot-password writes a token and sends, or publishes, only for a known one, before it answers.
**Decision.** Login compares the password against a dummy hash when no user is found.
Forgot-password answers 200 first and runs its work through `runInBackground`, which shutdown
drains (ADR-0054). **Options considered.** Padding forgot-password to a fixed time: the floor would
have to exceed the slowest send. **Consequences.** A failure in forgot-password's work no longer
answers 500; it is logged and reported to Sentry (review L3). With the queue off, a crash after
the answer loses the request.

Promoted to the architecture decision registry as
**[ADR-0111](../../../explanation/decisions/adr-0111-credential-limits-and-equal-timing.md)**,
with D-04. That file is authoritative; this entry is a pointer for the reasoning above.

## D-04 — Credential limits apply to new values only

- **Status:** Accepted (approved by the owner in the plan, 2026-12-09)
- **Date:** 2026-12-09

**Context.** Y10: the username is capped (ADR-0101), the email and password are not. A long email
reaches the `VARCHAR(255)` column and answers 500; bcrypt ignores a password past 72 bytes.
**Decision.** An email is at most 254 characters everywhere. A new password, on register, change
and reset, is at most 72 bytes in UTF-8. Login and the current-password field take any length.
**Options considered.** Capping login too: a user who registered with a longer password could no
longer sign in. **Consequences.** A password longer than 72 bytes set before this still works,
and still means only its first 72 bytes.

Promoted to the architecture decision registry as
**[ADR-0111](../../../explanation/decisions/adr-0111-credential-limits-and-equal-timing.md)**,
with D-03. That file is authoritative; this entry is a pointer for the reasoning above.
