# Lakira Backend to Frontend CI/CD Handoff

Written **February 16, 2026**; auth, CORS, CI-gate and path details re-checked against the code on
**2026-09-24**. This document captures the backend details needed to implement frontend CI/CD safely.

---

## 1. Environment Matrix (Dev/Staging/Prod) + FE-Consumed Env Vars

FE convention: keep these equal per environment:

- `API_URL`
- `NEXT_PUBLIC_API_BASE_URL`

| Target env            | `API_URL`                                            | `NEXT_PUBLIC_API_BASE_URL`                           | Backend health URL                                          | Status                                             |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------- |
| `dev`                 | `http://localhost:5000/api/v1`                       | `http://localhost:5000/api/v1`                       | `http://localhost:5000/api/v1/health`                       | Active (`npm run dev`; Compose `app` is on `8001`) |
| `staging` / `preview` | `https://lakira-backend-staging.onrender.com/api/v1` | `https://lakira-backend-staging.onrender.com/api/v1` | `https://lakira-backend-staging.onrender.com/api/v1/health` | Active                                             |
| `prod`                | `TBD`                                                | `TBD`                                                | `TBD`                                                       | Production backend URL not available yet           |

Secret naming already used in docs:

- FE CI secret: `STAGING_API_BASE_URL` (feed both FE vars in CI)
- BE CI secret: `STAGING_BASE_URL` (the `smoke_staging` job; same value as above), and
  `STAGING_SMOKE_EMAIL` and `STAGING_SMOKE_PASSWORD`, the backend's own smoke account (ADR-0095)

---

## 2. API Contract Source of Truth + Versioning/Compatibility Policy

### Source of truth

- Committed OpenAPI spec: `docs/reference/api/lakira-backend-openapi.json`
- Runtime endpoint: `GET /api/v1/docs/openapi.json`
- Generation command: `npm run docs:openapi:generate`

### Current compatibility policy

- The live API namespace is versioned under `/api/v1/*`.
- Any FE-visible contract change must update:
  - backend implementation,
  - OpenAPI spec,
  - contract tests (Schemathesis),
  - FE integration points.
- For potentially breaking changes, backend and frontend must explicitly decide whether to:
  - keep backward compatibility in `v1`, or
  - introduce `v2` endpoints and run a controlled migration.

### Field limits the frontend mirrors

- **An email** is at most 254 characters on every route that takes one, with at most 64 before the
  `@` and at most 63 in each part of the domain, none of which starts or ends with a hyphen; any
  other answers 400 on `email` (ADR-0146). The spec states the rule as a pattern.
- **A new password** (register, change-password, reset-password) is 8 characters to 72 bytes in
  UTF-8, bcrypt's limit; shorter or longer answers 400 on `password` (ADR-0129, #467). A character
  outside ASCII is two to four bytes, so cap the field by bytes, or at 18 characters of any kind.
  Login takes a password from 6 characters up, with no upper limit, so one set under the older
  rules still signs in: do not hold the login form to the new-password rule (ADR-0111, #317).
- **Forgot-password** answers 200 before it does anything, for every address; a reset email may
  arrive a moment after the answer (ADR-0111).
- **A category's name** (`POST` and `PUT /metric-categories`) is trimmed, then must be 1 to 64
  characters, counted as code points, with no control characters; anything else answers 400 on
  `body.name`. Color and icon are at most 255 and hold no NUL byte. Before 2026-12-09 a name only
  had to be non-empty, so an existing category can hold a longer name, which a `PUT` sending it
  back unchanged now refuses (ADR-0110, #388).

---

## 3. Auth, CORS, CSRF, Cookie/Domain/SameSite

### Auth strategy

- Requests authenticate with a short-lived **access token** as a Bearer header
  (`Authorization: Bearer <token>`), HS256-signed. Lifetime is `ACCESS_TOKEN_TTL_SEC`, default
  **900 s (15 minutes)**.
- `POST /api/v1/auth/login` and `POST /api/v1/auth/register` return the access token as
  `data.token` **and** set a **refresh token** cookie (see below).
- `POST /api/v1/auth/refresh` reads that cookie, rotates it (single use; reuse revokes the whole
  token family), sets a new cookie and returns a new `data.token`.
- **A session ends after 14 days unused** (`REFRESH_TOKEN_TTL_DAYS`), **or 30 days after its sign-in**
  (`SESSION_MAX_DAYS`), however much it is used. A refresh or an organization switch does not restart
  the 30 days; a password change does. The refusal is the same `401` as for any expired refresh token,
  so send the user to sign in as before. The cookie's `Max-Age` is what is left of its token, so near
  the end it is shorter than 14 days (ADR-0130, #468).
- `POST /api/v1/auth/logout` revokes the refresh-token family of the cookie the request carries,
  server-side, and clears the cookie. Without the cookie it revokes nothing; a browser on the API's
  origin sends it, and a server-side caller sends it itself (ADR-0096).
  A `500` means the session may not have ended; the cookie is kept, so the call can be repeated (#435).
  The FE should also drop its in-memory access token.
- A password change is `POST /api/v1/auth/change-password` with `currentPassword`, `password`
  and `passwordConfirmation` (ADR-0098). `PUT /api/v1/auth/profile` changes only `username` and
  `isPublicProfile`, and answers `400` to a body carrying `password` or `email`. A wrong current
  password is a `400` with `errors: [{ field: "currentPassword", ... }]`, never a `401`, so the
  session survives a typo; after 5 wrong ones within 15 minutes the route answers `429` with
  `Retry-After`. They are counted per session (ADR-0148): signing out and in again starts a new count.
- An email change is `POST /api/v1/auth/change-email` with `currentPassword` and `email`
  (ADR-0099). It shares change-password's count of wrong current passwords and answers the same
  `400` on `currentPassword`; the account's own address is a `400` on `email`, one another account
  holds is a `409`. A `202` means pending, not done: the account keeps its address until the link
  sent to the new one is opened. The link goes to `FRONTEND_EMAIL_CHANGE_URL?token=...`, a page
  the frontend serves, which posts `{ token }` to `POST /api/v1/auth/confirm-email-change` with no
  session needed (the link may be opened on another device). That answers `200` once the email has
  changed and is verified, a generic `400` for an unknown, used, replaced or expired link (24
  hours), and `409` if the address was taken meanwhile. The old address is sent a notice naming
  the new one masked. A new request replaces a pending one, and a password change or reset
  cancels it. Sessions continue; a profile fetched after the confirmation shows the new address.
- A password reset (`POST /api/v1/auth/reset-password`) or a password change ends every session
  the user has: each refresh cookie issued before it answers `401` at `/auth/refresh`. A change
  sends the session making it a new refresh cookie with its `200`, so that session continues;
  whatever relays the backend's `Set-Cookie` must relay this one too, or the session ends when its
  access token expires. Access tokens already issued stay valid until they expire (ADR-0097), but
  one from before the change cannot switch organization: `/switch-org` answers `401` until the
  session has refreshed, which gives it a token from the new password (ADR-0109). A login that
  raced the change returns a cookie that answers `401` at its first refresh.
  A change or reset also emails the account's address that its password was changed (ADR-0099).
- `POST /api/v1/auth/forgot-password` answers `429` after 3 requests for an address in 15 minutes. The
  link in the newest email still works then, and the message says so, in the same words for every
  address (ADR-0148). A completed reset also ends a sign-in lockout.
- **Sessions** (ADR-0131, #469). `GET /api/v1/auth/sessions` lists the user's open sessions in every
  organization as `data.sessions`, the caller's own first, then the most recently used, at most 100:
  - `id` stays the same through every refresh and switch. A password change starts a new session.
  - `startedAt` is the sign-in. `lastUsedAt` is the last sign-in, refresh or switch, so it can trail
    real use by the access token's lifetime.
  - `userAgent` is the raw header of that last use, cut to 512 characters, or `null`: text the client
    chose, so show it as text. **A server that refreshes for a browser must send the browser's
    `User-Agent`,** or the entry names the server after the first refresh.
  - `isCurrent` is true for the session of the refresh cookie the request carries, and false on every
    entry without one.
- `POST /api/v1/auth/sessions/{id}/end` ends one session, and
  `POST /api/v1/auth/sessions/end-others` every one but the caller's, listed or not. Both take
  `{ currentPassword }` and answer `200`. They share change-password's count of wrong current passwords:
  a `400` on `currentPassword`, then `429` with `Retry-After`.
  - An `id` that is unknown, already ended or another user's is a `404`: refresh the list.
  - `end-others` needs the session's refresh cookie, which names the one that stays. Without the cookie
    of an open session it answers `401` and ends nothing. It does not rotate the cookie.
  - To end the user's own session use `/auth/logout`, which also clears the cookie. Ended by its `id`,
    its next refresh answers `401`.
  - An ended session cannot refresh or switch, but the access token it holds works until it expires, up
    to 15 minutes, as after a logout or a password change. Say so where the user ends one.
- Other auth routes: `/forgot-password`, `/reset-password`, `/verify-email`,
  `/resend-verification`, `/switch-org`, `/leave-org` (all under `/api/v1/auth`).
- `GET /api/v1/organizations` lists the caller's organizations, each with `organizationId`,
  `name`, `slug`, `role`, `joinedAt` and `isCurrent` (true for the one the token is scoped to).
  Any listed `organizationId` is a valid body for `POST /api/v1/auth/switch-org`, which returns a
  new `data.token` and refresh cookie scoped to that organization. It needs the session's refresh
  cookie as well as the access token, and answers `401` without it: it rotates that cookie, as
  `/auth/refresh` does, and ends no other session. A cookie already rotated away ends its session,
  so a switch and a refresh must not race with the same cookie (ADR-0120).
- An organization may have several owners (ADR-0154). `POST /api/v1/memberships/{id}/make-owner` with
  `{ currentPassword }` makes a member an owner beside the caller, and answers `200`. It shares
  change-password's count of wrong current passwords: a `400` on `currentPassword`, then `429` with
  `Retry-After`. To hand an organization over, an owner makes someone an owner, then changes their own
  role with `PATCH /api/v1/memberships/{id}`, which takes `admin` or `member` as before and refuses the
  last owner with a `400`.
  - A new owner can remove the one who added them: say so before the password.
  - `403` can also mean that the caller stopped being an owner a moment ago: refresh the member list.
- Someone removed from an organization gets a `401` on their next request. If it was their only one,
  they have a new, empty one that they own, and signing in opens it.
- `POST /api/v1/auth/leave-org` with `{ organizationId }` lets the caller leave the organization their token is
  scoped to, whatever their role (ADR-0155). It answers as `/switch-org` does, with a new `data.token` and refresh
  cookie, so a client goes on the same way: reload into the new organization, which `GET /organizations` marks
  `isCurrent`. That is the one they have been in the longest, or a new, empty one when it was their only one.
  - It needs the refresh cookie too, and must not race with a refresh, as for a switch. It asks for no password: ask
    the person to confirm, and say that what they recorded stays with the organization and that coming back needs an
    invite.
  - `400`: they are the last owner. They make someone else an owner first.
  - `403`: the session is in another organization by now, such as after a switch in another tab. Reload.
  - Their other devices in that organization get a `401`, and sign in again.

### CORS behavior

- CORS origin is controlled by backend env var `CORS_ORIGIN`: a comma-separated allowlist of exact
  origins (ADR-0034). Each entry is kept as its origin, lowercase with no trailing slash, and one
  with a path, query or credentials is refused at startup (ADR-0088). Unset, it defaults to
  `http://localhost:3000`.
- Backend has `credentials: true` — required for the refresh cookie.
- Allowed methods: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`.

Guidance for FE deployment surfaces (documentation-only, no backend code change in this task):

| FE surface    | CORS expectation                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Local FE      | `CORS_ORIGIN=http://localhost:3000`                                                                                           |
| Preview FE    | List each preview origin in `CORS_ORIGIN` (comma-separated). No wildcards; case and a trailing slash do not matter (ADR-0088) |
| Production FE | `TBD` until FE production domain is finalized                                                                                 |

### CSRF and cookies

- The refresh token is an **httpOnly cookie** named `<app>_refresh` (`lakira_refresh` for this
  repo), `SameSite=Strict`, `Path=/api/v1/auth` (ADR-0096), `Secure` in staging and production. The
  FE never reads it; it only needs to send `credentials: "include"` on the operations whose contract
  names the cookie: `/auth/refresh`, `/auth/logout`, `/auth/switch-org`, `/auth/leave-org`, `/auth/sessions` and
  `/auth/sessions/end-others`. No `Domain` attribute is set, so it is host-only.
- `SameSite=Strict` means the FE and API must be same-site for the cookie to be sent. A
  cross-site setup (different registrable domains) will not refresh; do not weaken it to `None`
  without a CSRF defence (open finding F7).
- No CSRF token contract is enforced. The access token is a header, and the cookie is `Strict` and
  scoped to one path.

### Important release risk to resolve before full FE CD

- Both risks previously listed here are resolved: `PATCH` is in the CORS allow-methods, and
  `CORS_ORIGIN` accepts multiple origins. The remaining one is the `SameSite=Strict` constraint
  above for cross-site preview domains.

---

## 4. FE/BE Release Dependency Rule

Use this release rule:

| Change type                                          | Can FE and BE deploy independently? | Recommended order                                                       |
| ---------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------- |
| FE-only UI/internal changes (no API contract change) | Yes                                 | FE deploy anytime                                                       |
| BE-only internal changes (no API contract change)    | Yes                                 | BE deploy anytime                                                       |
| Backward-compatible API additions/changes            | Partially (coordinate)              | BE first (staging `smoke_staging` green), then FE                       |
| Breaking API changes                                 | No                                  | Introduce compatibility/versioning plan first, then coordinated rollout |

Minimum gate before FE production promotion:

1. Backend staging health green.
2. Backend checks green: `contract_local` (Schemathesis, pre-deploy), plus `smoke_staging` on the `staging` branch.
3. FE CI checks green against staging API base URL.

---

## 5. Smoke-Check Targets + Non-Prod Test Account Flow

### Smoke endpoints

- `GET /api/v1/health` -> expect `200` and `status: ok`
- `POST /api/v1/auth/login` -> expect `200` and token in payload
- `GET /api/v1/auth/profile` with bearer token -> expect `200`
- `GET /api/v1/metrics?limit=1` with bearer token -> expect `200`

### Non-prod account flow

- Local deterministic user (seed script): `contract-primary@lakira.dev` / `ContractPrimary!123`
- Staging: use a dedicated synthetic test account (documented example: `staging-tester@lakira.app`). The CI smoke suite needs no account or token
- Do not commit staging credentials; store them only in GitHub/Vercel secrets

### Reading emailed tokens (verify, reset, invite)

- **Local:** the backend's Compose stack runs Mailpit, and every email the API sends lands there.
  The inbox is at `http://localhost:8025`; the API is `GET /api/v1/search?query=to:"<address>"`,
  then `GET /api/v1/message/{ID}`, whose `Text` holds the link with `token=`. `DELETE
/api/v1/messages` empties the inbox between tests. Recipe and a Cypress helper:
  [`../how-to/development/read-outbound-email.md`](../how-to/development/read-outbound-email.md).
- **Staging (Render):** still delivers through Resend, so tokens arrive only in real inboxes. The
  VPS staging stack (ADR-0042) can run Mailpit too; `EMAIL_PROVIDER=mailpit` is allowed there.
- **Production:** `EMAIL_PROVIDER=mailpit` is refused at startup (ADR-0048), and
  `EMAIL_PROVIDER=console`, which logs email bodies, is refused in staging and production
  (ADR-0049).

### Example post-deploy smoke sequence

```bash
curl -fsS "$STAGING_BASE_URL/health"

TOKEN=$(curl -fsS -X POST "$STAGING_BASE_URL/auth/login" \
  -H "content-type: application/json" \
  -d '{"email":"<staging-test-email>","password":"<staging-test-password>"}' \
  | jq -r '.data.token')

curl -fsS "$STAGING_BASE_URL/auth/profile" \
  -H "Authorization: Bearer $TOKEN"

curl -fsS "$STAGING_BASE_URL/metrics?limit=1" \
  -H "Authorization: Bearer $TOKEN"
```

---

## 6. References

- `docs/reference/environments.md`
- `docs/reference/ci-pipeline/pipeline-overview.md`
- `docs/reference/ci-pipeline/workflow-guidelines.md`
- `docs/explanation/testing-strategy.md`
- `scripts/seed-contract-tests.ts` (the data the contract tests run on)
- `src/server.ts`
- `src/features/shared/auth/infrastructure/http/authMiddleware.ts`
- `src/features/shared/auth/infrastructure/http/controller.ts` (cookie settings)
- `src/features/shared/auth/infrastructure/providers/JwtTokenProvider.ts`

---

## 7. Unresolved (TBD - Deferred)

These items are intentionally unresolved for now and will be completed later when production setup is ready.

| Item                                           | Current value | Follow-up question                                                                          |
| ---------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------- |
| Production backend API base URL                | `TBD`         | What is the exact production backend API base URL (must include `/api/v1`)?                 |
| Production frontend domain (for CORS guidance) | `TBD`         | What is the final FE production domain that backend should allow as `CORS_ORIGIN` guidance? |
