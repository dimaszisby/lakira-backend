# ADR-0154 — An organization may have several owners, and is handed over by adding one and stepping down

- **Status:** Accepted
- **Date:** 2026-12-27
- **Related:** builds on [ADR-0030](./adr-0030-membership-role-replaces-users-role.md), whose roles stay as they are, and on
  [ADR-0116](./adr-0116-a-refused-password-attempt-is-a-domain-error.md) and
  [ADR-0148](./adr-0148-a-reset-ends-the-lockout-and-sessions-count-apart.md) for the password it asks for
- **Origin:** issue #464 (finding G2 of the dated run of 2026-12-23); the owner chose this on 2026-12-27

> **Status note (2026-12-28).** [ADR-0155](./adr-0155-anyone-but-the-last-owner-may-leave.md) adds a way to leave, so a
> former owner no longer has to ask an owner, as § Consequences says.

---

## Context

Only registration made an owner, and no route could make another. So an owner could not hand their organization over, and
one who lost their account left it with nobody who could manage it: someone had to edit the database.

The rules for several owners were already there, and nothing could reach them: a demotion and a removal lock the owners'
rows, and refuse the last one (#389).

A removal had a gap of its own. Everyone gets one organization when they register, and no route makes another. Someone removed
from their only one could not sign in again: login answers 403 to a person with no organization. A handover makes that likely,
since the former owner's first organization is the one they give away.

## Decision

1. **An owner makes an active member an owner with `POST /memberships/{id}/make-owner`.** It works at once, and the new owner
   does not have to accept: they already joined, and may step down.
2. **It asks for the current password.** A new owner may remove every other, so a stolen access token must not be enough. The
   password goes through `ConfirmCurrentPassword` and `credentialRateLimiter`, as on every route that asks for it.
3. **A handover is two steps: make an owner, then change your own role.** `PATCH /memberships/{id}` stays as it was, takes only
   `admin` and `member`, and still refuses the last owner. An owner may change or remove another owner.
4. **Everyone it concerns is told by email:** the new owner, and every other owner, the one who did it included. Neither email
   names the organization or a person, as the invite email does not.
5. **All three actions check under the owners' lock that the caller is still an owner,** and answer 403 if not. With several
   owners, one can be demoted while their own request is on its way.
6. **Someone removed from their only organization gets a new, empty one that they own,** in the same transaction, made as at
   registration. Their row is locked first, so two organizations that remove them at once cannot leave them with none.

## Options considered

- **One owner, and a transfer that swaps the two roles.** Rejected by the owner: an organization with one owner still depends on
  one account, and a transfer to the wrong person cannot be taken back.
- **A transfer that the other person accepts by email.** Rejected: safer for a stranger, but the person is a member already, and
  it needs a token, a table and an expiry.
- **`owner` as a role that `PATCH /memberships/{id}` takes.** Rejected: that route asks for no password, and making it ask for one
  only for one value would change it for every client.
- **No password.** Rejected by the owner: see 2.
- **Refuse to remove someone from their only organization.** Rejected by the owner: an owner could then not remove a member who
  never had another.
- **Let someone with no organization sign in.** Rejected: every request is scoped to an organization, so each route would need an
  answer for a person without one.

## Consequences

- An owner may remove the person who made them one. The password and the emails are the only safeguards.
- The data of someone who is removed stays with the organization they left, as before. The new one is empty.
- Nobody can remove themselves, so a former owner who wants to leave asks an owner. A way to leave is a task of its own.
- Two owners who demote each other at once: the second is refused with 403, not 400, since they are no longer an owner.
- The end of a new personal organization's slug is random, no longer part of the user's id: the first one may still hold that.

## Enforcement

- `__tests__/integration/api/organization-several-owners.test.ts` and `organization-keeps-an-owner.test.ts`, on the real
  database: a handover from start to finish, who is refused, who is told, and the requests that meet.
- Unit tests of `MakeOwner`, `ChangeMemberRole` and `RemoveMembership`.
- The `roles` and `tenants` security probes call the route, and `audit-probe-routes.test.ts` fails when the probes do not know a
  route.
