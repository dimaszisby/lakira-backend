# ADR-0117 — Invite and verification links are spent conditionally; a reset voids all reset links; invites have an hourly budget

- **Status:** Accepted
- **Date:** 2026-12-15
- **Related:** issue #373 (findings Z2, Z3 and the rest of Y11, dated run of 2026-11-29). Extends
  the conditional spend that `credential-changes` D-11 gave reset and email-change links (#351) to
  invite and verification links, and
  [ADR-0093](./adr-0093-a-reinvite-replaces-the-pending-invite.md) (a re-invite replaces the
  pending invite). Adds a route budget beside
  [ADR-0101](./adr-0101-an-invite-carries-no-inviter-text-and-needs-a-verified-address.md) (an
  invite carries no inviter text and needs a verified address).
- **Origin:** the plan of #373, approved by the owner on 2026-12-15, who chose the invite budget
  over accepting it and asked for verify-email to be made atomic too

> **Status note (2026-12-26).** After the spend, an accept also checks that the invite's sender may still
> invite ([ADR-0144](./adr-0144-an-invite-ends-with-its-senders-right-to-invite.md)).

> **Status note (2026-12-24).** Two requests at once no longer leave two live links (#392, Q64):
> `RequestPasswordReset` and `RequestEmailVerification` take the user's row lock first, in the transaction
> that voids the earlier links and adds the new one, with the queue on or off. A transaction alone did
> not stop it, since neither request sees what the other has not committed. The lock also puts the user's
> row before that user's links on every path. A confirmed email change took them in the other order, and
> could deadlock with an email job (#415). Decision 2 stays: a reset still voids every link.

---

## Context

The dated run of 2026-11-29 left three items open.

- **Z2.** Two link spends read the row, acted, then marked it spent with an unconditional
  `UPDATE … WHERE id = ?`. `AcceptInvite` created the membership before marking the invite, outside
  any transaction. An accept that had read the invite before a re-invite deleted it still created
  a membership with the old role, and the re-invite's lower-role invite stayed pending. A test
  holding the re-invite's delete open reproduced it. `VerifyEmail` had the same shape, accepted in
  a comment as harmless.
- **Z3.** `ResetPassword` spent only its own link. Two forgot-password requests racing can each
  void the user's links and insert one, so two links live; after a reset with one, the other
  still worked for its 15 minutes. `ChangePassword` and `ConfirmEmailChange` already voided every
  reset link.
- **Y11's rest.** Invites shared `userRateLimiter`: 50 per 15 minutes, about 200 an hour, each
  mailing an address the caller picks.

## Decision

1. **An invite link and a verification link are spent by one conditional update, in the
   transaction that acts on them.** The update names the row and requires it unspent and
   unexpired, and the invite's also requires the token hash the caller presented, so a link the
   sender replaced in the meantime is refused. It is true when one row changed; false answers the
   same generic 400 as an unknown link, and rolls back what the transaction wrote.
   - `AcceptInvite` spends first, then looks for a membership and creates one, all in one
     transaction. A re-invite's delete and the spend both take the invite row's lock; under read
     committed the second re-checks its `WHERE` against the committed row. Delete first, and the
     spend finds nothing. Spend first, and the delete's `accepted_at IS NULL` no longer matches,
     so it leaves the accepted row. Of two accepts, the second finds nothing to spend.
   - `VerifyEmail` saves the user, then spends last, the order `ResetPassword` uses: the user row
     is locked before verification links, as `ConfirmEmailChange` locks them. A verification
     racing a confirmed email change that revoked its link rolls back.
2. **A reset voids every reset link the user has.** `ResetPassword` spends with one statement,
   `spendVoidingOthers`: it marks every unused link of the user spent and is true only when the
   presented link was among them and unexpired. It has the shape of the void
   `RequestPasswordReset` runs before it mints a link, on the same `(user_id, used_at)` index, so
   the two take the user's link rows in the same order. A spend followed by a separate void could
   lock in the opposite order to a racing request.
3. **Invites have an hourly budget per user.** `inviteRateLimiter` on
   `POST /organizations/:id/invites`, after `authMiddleware` and `userRateLimiter` and before
   `requireVerifiedEmail`: keyed `invite:<userId>`, its own store prefix, an hour's window,
   `RATE_LIMIT_INVITE_USER_MAX`, default 20. Twenty an hour lets an admin bring in a small team at
   once and cuts the ceiling to a tenth of what it was. A refused request, such as an unverified
   caller's, counts too; it sends no mail.

## Options considered

- **Read the row `FOR UPDATE`, then act.** It serialises as well, but adds a statement and a
  repository method per link, and a reader can forget the lock; the conditional update cannot be
  written without its condition.
- **A serializable transaction.** It would need a retry on every serialization failure, on routes
  that today answer once.
- **Accept Y11's rest in `known-gaps.md`.** The owner chose the budget.
- **A budget per organization or per recipient.** Neither has a key the limiter stores today; a
  per-user budget is the shape every other limiter keyed by user has.

## Consequences

- The two repository ports changed: `markAccepted` and `markUsed` became `spend`, and the reset
  port's `spend` became `spendVoidingOthers`. The token entities lost their in-memory `markUsed`
  and `markAccepted`, which nothing called, so nothing invites a spend that skips the condition.
- `MembershipRepository.findByUserAndOrg` takes an optional transaction.
- The budget is per user, not per organization or recipient: an organization with several admins
  can send more, and one address can be re-invited up to the budget, each re-invite mailing it
  again. Without Redis, outside tests, the in-memory store counts per instance, as every limiter
  does.
- A membership row in another status (`invited`, `removed`) still meets the unique constraint on
  accept and answers 409, as before; the spend rolls back with it.
- This does not claim the auth paths are free of deadlocks. Postgres aborts one side of a cycle,
  and a reset or a verification refused that way left its link unspent.

## Verification

- `__tests__/integration/api/organization-membership.test.ts`: a re-invite's delete held open
  while an accept waits on the row lock, then committed: the accept answers 400 and no membership
  exists, and the new invite accepts with the lower role. Two accepts of one invite: one 200, one
  400, one membership. `spend` refuses an expired invite and a second spend. Against the code
  before this change the first two fail.
- `__tests__/integration/api/auth-password-reset.test.ts`: with a second live link seeded, a reset
  leaves none live and the other link answers 400.
- `__tests__/integration/api/auth-verify.test.ts`: two verifications of one link, one 200 and one 400. `EmailVerificationTokenRepositorySequelize.integration.test.ts`: `spend` refuses a spent, an
  expired and a revoked link.
- `__tests__/unit/features/auth/infrastructure/http/organization.router.test.ts` pins the invite
  route's chain; `rate-limiter.test.ts` and `rate-limiter.envelope.test.ts` hold the limiter's key,
  window, prefix and 429.
