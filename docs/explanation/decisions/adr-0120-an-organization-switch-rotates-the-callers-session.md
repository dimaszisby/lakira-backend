# ADR-0120 — An organization switch rotates the caller's own session

- **Status:** Accepted
- **Date:** 2026-12-18
- **Related:**
  - finding K3 of the dated run of 2026-12-16 (`audit-2026-12-16.md` § 6 and § 9 item 2), P2,
    tracked as repository security advisory GHSA-c85h-hc5g-2hcg rather than an issue
    (`docs/reference/issue-tracker.md`: a security problem is never an issue).
  - Amends [ADR-0109](./adr-0109-a-session-carries-its-password-version.md): decision 2's
    "an organization switch stamps the version its access token was signed under".
  - Amends [ADR-0097](./adr-0097-a-password-reset-or-change-ends-every-other-session.md): its
    statement that a switch revokes every session.
  - Keeps [ADR-0043](./adr-0043-session-issuance-at-every-authenticated-entry-point.md) (a switch
    issues a session) and [ADR-0096](./adr-0096-the-refresh-cookie-is-scoped-to-the-auth-routes.md)'s cookie
    path, `/api/v1/auth`, which already covers `/auth/switch-org`.
- **Origin:** the owner chose, in the plan for K3 on 2026-12-18, to rotate only the caller's
  session, leaving the user's other devices signed in, and to roll the frontend out first.

---

## Context

`POST /auth/switch-org` was authenticated by the bearer access token alone. It revoked every
refresh-token family the user had, then minted a new 30-day family in the target organization and
set it as a cookie on whoever called. The dated run of 2026-12-16 reproduced the cost (K3): a
bearer token and no cookie, switching to the caller's own organization, answered 200 with a
`Max-Age=2592000` refresh cookie. After the access token expired, that cookie still refreshed, and
the real user's own cookie answered 401.

An access token lives `ACCESS_TOKEN_TTL_SEC` (900 s) and is the credential most exposed: it travels
on every request, and a log, a proxy or a script in the page can leak it. A switch turned one leak
into a month-long session, and signed the user out everywhere while doing it.

## Decision

1. **A switch needs the caller's refresh cookie.** The controller reads it as `/auth/refresh` does,
   and answers 401 "No refresh token provided" without one. The bearer token still has to be valid,
   its user must hold an active membership in the target organization (403 otherwise), and its
   `pv` must match the user's password version (401, ADR-0109 decision 4), all checked before
   anything is written.
2. **A switch is a rotation into another organization.** `SwitchOrganization` delegates to
   `RotateRefreshToken` with two inputs refresh never passes:
   - `organizationId`, the target: the new token is issued there, and rotation checks the
     membership again inside its transaction;
   - `expectedUserId`, the bearer's user: a cookie that belongs to someone else answers 401 and
     rolls back, revoking nothing. A cookie is not evidence of theft from a family it does not
     belong to.

   Everything else is a refresh: the cookie's row is locked; a revoked, rotated-away or expired
   token is refused and its family revoked, as reuse; a stale password version is refused
   (ADR-0109 decision 3); the new token stays in the cookie's family and carries the cookie's
   password version.

3. **A switch ends no other session.** The user's other devices keep their sessions, each in the
   organization it was in. Ending every session belongs to a password change or reset (ADR-0097),
   and to a membership's removal, which every refresh checks.

## Options considered

- **Cap the new token at the access token's remaining life.** Rejected: a refresh issues each new
  token for a full `REFRESH_TOKEN_TTL_DAYS`, so one refresh inside the cap restored a month.
- **Ask for the password on every switch.** Rejected: friction on a routine action, and the cookie
  already proves the session the switch acts on.
- **Keep revoking every session on a switch.** Rejected by the owner: switching on one device would
  sign out the others, and with the cookie required it guards against nothing.
- **Accept the cookie when sent, and the bearer alone otherwise, for a transition.** Rejected: K3
  would stay open for as long as the transition ran. The frontend change is made first instead.

## Consequences

- **A leaked access token alone mints nothing.** It can still call the API until it expires, as
  ADR-0097 accepts, but it cannot outlive its 900 s or end the user's sessions.
- **Clients must send the refresh cookie to `/auth/switch-org`.** A browser calling the API
  directly sends it, since the cookie's path is `/api/v1/auth`. lakira-frontend's proxy stores the
  token under its own name and must send it as `lakira_refresh`, as its refresh call already does.
  That change ships first; this one is promoted after it.
- **A switch presented with a spent cookie is reuse:** it revokes that family and answers 401, as
  a refresh would. Two tabs switching at once with the same cookie end that session, as two tabs
  refreshing at once already do.
- **The cookie and the access token are bound by user, not by session.** A user's access token
  from one device with their cookie from another is accepted: both prove the same user, and the
  switch moves the session the cookie names.
- **A switch logs as a rotation:** `auth.refresh.success` carries `via: "switch"` and the target
  organization id, and a refused switch logs under the same `auth.refresh.*` lines a refresh does.
- **The switched session keeps its family**, so a logout after a switch ends it, and a later reuse
  of the pre-switch cookie revokes it.
- **A switch stamps the cookie's password version, not the access token's:** ADR-0109 decision 2's
  switch bullet no longer applies. The access token's `pv` is still compared before rotating.
- `RefreshTokenRepository.findActiveByUser` had no other caller and is removed.

## Enforcement

- `__tests__/integration/api/switch-org-needs-the-session.test.ts`: K3's case. A bearer token with
  no cookie answers 401 and sets none; with the caller's cookie the switch rotates within the
  family, its access token is scoped to the target, and the user's other session still refreshes;
  the pre-switch cookie presented again revokes the family; another user's cookie answers 401 and
  leaves that user signed in; a target the user is not a member of answers 403 and leaves the
  session; a logged-out cookie answers 401 and mints nothing.
- `__tests__/unit/features/auth/application/SwitchOrganization.test.ts` and
  `RotateRefreshToken.test.ts`: the order of the checks, the delegation, the user binding.
- The OpenAPI operation declares the cookie, and `docs:openapi:check` holds the spec to it.

## Links

- `src/features/shared/auth/application/use-cases/SwitchOrganization.ts`, `RotateRefreshToken.ts`
- `src/features/shared/auth/infrastructure/http/controller.ts`; `src/lib/openapi/openapi-docs.ts`
