# ADR-0129 — A new password is at least 8 characters

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:** issue #467; lakira-frontend#263 (finding S-15 of its security audit of 2026-11-28). Amends
  [ADR-0111](./adr-0111-credential-limits-and-equal-timing.md) decision 4, which set the upper limit
- **Origin:** the owner approved it on 2026-12-24, in the plan for #467

---

## Context

Register, change-password and reset-password accepted 6 characters. OWASP ASVS 5.0 requirement 6.2.1 (level 1)
asks for at least 8, and strongly recommends 15.

The new-password rule was built on the rule login uses, so raising the shared minimum would have refused the
sign-in of everyone whose password has 6 or 7 characters.

## Decision

1. **A new password is at least 8 characters,** on register, change-password and reset-password. The number is
   `NEW_PASSWORD_RULE.min` in `src/shared/constants/credential-rules.ts`, beside the 72-byte limit. The
   confirmation field follows it.
2. **Login keeps its own minimum of 6,** and the current-password field takes any length. A password set before
   still signs in, and can be used to set a new one.
3. **Nobody is made to change a password.** The new minimum applies the next time one is set.

## Options considered

- **15 characters.** ASVS recommends it. Rejected for now: 8 is what level 1 requires, and what the frontend
  asked for.
- **Raise login's minimum too.** Rejected: it locks out users whose password is right.
- **Make users with a short password set a new one.** Rejected: the server learns a password's length only while
  its user signs in, and sign-in is already bounded by the login lockout (ADR-0032).

## Consequences

- The API contract is stricter: `minLength` rises from 6 to 8 on both fields of the three requests. The
  frontend's contract check fails until it syncs, and its login and new-password forms need separate minimums.
- Passwords of 6 or 7 characters remain until their owners change them.
- The length is counted in UTF-16 units, as before, so a character outside the basic plane, such as an emoji,
  counts as two.
