# ADR-0125 — A pending email change carries the password version it was asked for with

- **Status:** Accepted
- **Date:** 2026-12-23
- **Related:**
  - finding J1 of the dated run of 2026-12-19 (P3, credential changes), tracked as repository security
    advisory GHSA-9hwx-8vm8-9x4g rather than an issue (`docs/reference/issue-tracker.md`).
  - Completes decision 4 of [ADR-0099](./adr-0099-an-email-change-waits-for-the-new-address.md) (a
    password change or reset cancels a pending email change), with the mechanism of
    [ADR-0109](./adr-0109-a-session-carries-its-password-version.md).
- **Origin:** the owner approved the version, and its check at confirmation, in the plan for J2 and J1 on
  2026-12-23.

---

## Context

An email change asks for the current password (ADR-0098) and then waits for its link to be confirmed
(ADR-0099). A password change or reset is to end every email change asked for before it. That
guarantee should not depend on the order in which two requests commit.

ADR-0109 met the same question for sessions, and answered it by stamping each with the password version it
was opened under and comparing at use.

## Decision

1. **A pending email change stores `password_version`**, the version of the password that was verified.
   `CreateEmailChangeTokenDTO` requires it.
2. **A confirmation compares it with the user's, under the user's row lock** (`findByIdForUpdate`). A
   mismatch answers the generic 400 of ADR-0099 and rolls back. The lock makes a password write in progress
   commit first, so the version compared is the last one. It comes after the token's, ADR-0099's order, and
   is `FOR NO KEY UPDATE`, so a token job's insert for the same user does not wait for it.
3. **A request reads the user again in the transaction that stores the change**, and refuses as for a wrong
   current password when the version moved since it was checked, as a password change does (ADR-0109).
   This is the early, honest answer; decision 2 is the guarantee.
4. **A password change and a reset still cancel the pending rows they see.**

## Options considered

- **Check only when the change is requested.** Rejected: the check belongs where the change takes effect.
- **Cancel pending rows a second time, after the user row is written.** Rejected: it takes the two locks in
  the opposite order to a confirmation, and every new path that sets a password would have to repeat it.
- **Lock the user row first on every path.** Rejected: it reverses the order of ADR-0097 and ADR-0099.

## Consequences

- No email change outlives the password it was asked for with, however the requests interleave.
- A path that sets a password through `UserRepository.save` ends pending email changes without having to
  know about them, since the save bumps the version.
- One column, `NOT NULL DEFAULT 0`. A link sent before the migration still works for a user who never
  changed their password; any other user asks for the change again. Links live 24 hours.
- During a rolling deploy, a change requested through an instance on the old code is stored at version 0
  in the same way, and one confirmed through such an instance is not compared: the guarantee starts when
  the last one stops.

## Enforcement

- `__tests__/integration/api/auth-email-change-password-version.test.ts`, on the real database: a request
  whose password changed after it was checked answers 400 and stores nothing; a change stored while a
  password change or a reset is running cannot be confirmed once it commits; a confirmation waits for a
  password write in progress; a user whose password changed earlier still confirms a new request.
- Unit tests of `RequestEmailChange` and `ConfirmEmailChange`.
- The compiler asks for the version when a change is created.

## Links

- `src/migrations/20261223000001-email-changes-carry-password-version.cjs`
- `src/features/shared/auth/application/use-cases/{RequestEmailChange,ConfirmEmailChange}.ts`
