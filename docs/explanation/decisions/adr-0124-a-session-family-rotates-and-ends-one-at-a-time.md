# ADR-0124 — A session family rotates and ends one at a time

- **Status:** Accepted
- **Date:** 2026-12-23
- **Related:**
  - finding J2 of the dated run of 2026-12-19 (P2, session handling), tracked as repository security
    advisory GHSA-g767-9r3h-w46c rather than an issue (`docs/reference/issue-tracker.md`: a security
    problem is never an issue).
  - Completes [ADR-0019](./adr-0019-refresh-token-storage-and-rotation.md) (rotation, reuse
    detection, logout) and keeps the lock order of
    [ADR-0097](./adr-0097-a-password-reset-or-change-ends-every-other-session.md).
- **Origin:** the owner approved the family lock in the plan for J2 and J1 on 2026-12-23.

---

## Context

ADR-0019 gives a session one family of refresh tokens, and two operations act on it: a rotation, which
spends one token and issues the next, and an end, by logout or by a refusal that revokes the family.
"The family ended" has to mean that none of its tokens refreshes afterwards, whatever else was running.
This record defines the order of the two operations. The lock is on the family rather than on its rows,
since a rotation adds a row.

## Decision

1. **A rotation and an end of the same family take the same lock**, a transaction-level advisory lock
   keyed by the family id, before they read or write its rows. Whichever comes second acts on what the
   first committed: an end revokes the token a rotation just issued, and a rotation finds its token
   revoked and issues nothing.
2. **The repository takes it, not its callers.** `findByTokenHashForUpdate` and `revokeFamily` of
   `RefreshTokenRepository` each lock the family first. `revokeFamily` requires a transaction, since the
   lock lasts as long as one.
3. **A refused refresh ends the family in its own transaction**, the one that read the token and holds
   the lock, instead of after it. The refusal is returned rather than thrown, so the revocation commits.
   The answer (401) is unchanged, and the log line still comes before the revocation, so a reuse is
   reported even if the write then fails.
4. **Ending every session of a user takes no family lock.** `revokeAllForUser`, which a password change
   or reset runs, revokes what it sees, and the password version refuses the rest at their next refresh
   (ADR-0109).

## Options considered

- **Lock the user row.** Rejected, as in ADR-0109: it reverses ADR-0097's order, sessions before the user
  row, and makes all of a user's sessions wait for one another.
- **A `refresh_token_families` table** with a row to lock and an end date. Rejected: a migration, a
  backfill and a second place that says whether a session is live, for what a lock does.
- **Repeat the revocation until no token is live.** Rejected: nothing bounds it while rotations continue.

## Consequences

- An ended family holds no token that refreshes. Access tokens already issued still live out
  `ACCESS_TOKEN_TTL_SEC`, as ADR-0097 accepts.
- Two requests on one session wait for each other. Different sessions, of the same user or not, do not;
  two families whose keys hash alike would only wait.
- A refresh makes one more round trip to the database, on the connection it already holds (ADR-0077).
- No lock cycle is added: the family lock is taken first, and no path that holds another lock asks for it.
- The lock is Postgres's own, and is released when the transaction ends, a lost connection included.
- It relies on read committed, Postgres's default and the only level this code uses: each statement after
  the lock reads what was committed before it was granted. A transaction at a stricter level would not.
- During a rolling deploy, an instance on the old code takes no family lock: the guarantee starts when the
  last one stops.
- A new path that ends or extends a family goes through these two methods.

## Enforcement

- `__tests__/integration/api/auth-session-family-ordering.test.ts`, on the real database, holds one side
  inside its transaction while the other arrives: a logout and a spent cookie each leave no live token, a
  rotation that waited for an end issues nothing, and the user's other session refreshes throughout.
- Unit tests of `RotateRefreshToken` and `RevokeRefreshTokenFamily`: the end runs in the transaction, and
  a reuse is logged even when it fails.
- The compiler asks for `revokeFamily`'s transaction.

## Links

- `src/features/shared/auth/infrastructure/persistence/RefreshTokenRepositorySequelize.ts`
- `src/features/shared/auth/application/use-cases/{RotateRefreshToken,RevokeRefreshTokenFamily}.ts`
