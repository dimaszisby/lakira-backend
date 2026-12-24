# ADR-0134 — An invite is saved before it is sent

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:** issue #392 (findings Q60, Q62 and Q63 of the audit run of 2026-12-04). Reverses decision 4 of
  [ADR-0105](./adr-0105-the-api-sends-an-email-after-its-transaction-commits.md), and with it the "With the queue off"
  rule of [ADR-0093](./adr-0093-a-reinvite-replaces-the-pending-invite.md). Extends
  [ADR-0054](./adr-0054-post-response-work-is-tracked-and-drained.md)
- **Origin:** the owner chose to save first on 2026-12-24, in the plan for #392, and approved the rest with it

---

## Context

With the queue off, as it ships and as staging runs, the request sends the invite email itself. Since ADR-0105 it sent
the email first and saved the invite after, so that a failed re-invite left the earlier invite and its link working.

A send can go out without the request learning of it, and the order then hurts the person invited:

- **A late delivery (Q63).** A send is given up after 10 s. If the provider delivers it anyway, nothing was saved, and
  the link never works.
- **A shutdown (Q60).** Shutdown cuts open connections after 5 s, then waits only for work registered with
  `runInBackground`. An invite still sending was not registered, so the database closed under it: the email went out
  and the save failed. The email change had the same gap, and lost the notice to the old address.
- **A race.** Two invites to one address both sent. The one refused with 409 had emailed a dead link.

With the queue on, the invite has been saved first since ADR-0070, and has stayed after a failed send since #376.

## Decision

1. **The invite is saved, then sent, with the queue on or off.** A failed send fails the request, and the invite stays.
   The inviter's retry replaces it and sends a new link.
2. **Shutdown waits for a request that is sending.** A route that sends an email before it answers runs that work
   through `runInRequest(label, task)` (`src/utils/background-tasks.ts`). The caller still gets the result or the error,
   and `drainBackgroundTasks` waits for it. Two routes do: the invite and `POST /auth/change-email`.

| With the queue off               | Before                       | Now                                                 |
| -------------------------------- | ---------------------------- | --------------------------------------------------- |
| The email arrives after the 10 s | Dead link                    | The link works                                      |
| The send fails                   | 500, nothing saved           | 500, the invite stays, and a retry replaces it      |
| A re-invite's send fails         | The earlier link still works | The earlier link is refused until a retry gets sent |
| Two invites race                 | Both emailed, one link dead  | The one refused with 409 emails nothing             |

## Options considered

- **Keep sending first, and wait for it at shutdown.** Fixes Q60 and leaves Q63 and the race. It protects the earlier
  link in one case, a re-invite whose send fails, where the inviter sees the error and can retry. The person holding a
  dead link sees neither.
- **Keep both links working** until the new email has gone out. It loses nothing, but needs a second token on the
  invite, a migration, and an accept that chooses between two roles.
- **Track every request in `catchAsync`,** not two routes. Rejected: a handler that never settles would hold every
  shutdown for the whole drain, and only a request that sends has work that must not be cut.

## Consequences

- A link that arrives names a saved invite. It works until it expires, is accepted, or is replaced.
- A re-invite whose send fails ends the earlier link. Before, that happened only with the queue on.
- The drain still ends after 10 s. An email change sends twice, the confirmation and then the notice, so a provider slow
  on both can still lose the notice. The drain's warning names what it left.

## Enforcement

- `__tests__/integration/api/organization-membership.test.ts`: a late link is accepted, and a failed send leaves an
  invite the retry replaces.
- `__tests__/integration/features/auth/api-sends-after-commit.integration.test.ts`: the invite is committed when the
  provider is called.
- `__tests__/integration/api/shutdown-waits-for-a-sending-request.test.ts`: both routes, with the connection cut
  mid-send.
- `__tests__/unit/utils/background-tasks.test.ts`: `runInRequest`.
