---
paths:
  - "src/**"
  - "__tests__/**"
  - "scripts/**"
  - ".github/**"
  - "Dockerfile*"
  - "docker-compose*"
  - ".env*"
  - "env.*"
  - "package.json"
  - "package-lock.json"
  - "SECURITY.md"
  - "docs/reference/security/**"
  - "docs/how-to/security/**"
  - "docs/internal/audits/security/**"
---

# Security

## Global Middleware Stack

Applied in this order by `mountHttpPipeline` (`src/shared/middleware/http-pipeline.ts`), which
`src/server.ts` calls once before it registers anything else (ADR-0061):

1. `requestIdMiddleware` — AsyncLocalStorage correlation id (ADR-0027). An incoming
   `x-request-id` is used only when it is 1 to 64 characters of `[A-Za-z0-9._-]`; anything else
   is replaced by a minted UUID
2. `accessLogMiddleware` — one line per request
3. `helmet()` — secure HTTP headers
4. `disallowTraceMethod` — blocks TRACE requests
5. `cors` — `CORS_ORIGIN` allowlist; ahead of the limiter so a browser can read a 429
6. `/api/v1/health` and `/api/v1/ready` — ahead of the limiter, so a platform probe is never
   throttled, and ahead of the parsers, so a probe reads no body. `/ready` runs its database and
   Redis checks at most once per 2 s window (`src/shared/utils/readiness-probe.ts`); a new check
   added to it goes through that probe. A check the API serves without is `optional` there: it is
   reported, and `/ready` stays 200, as for Redis with `REDIS_REQUIRED=false` (ADR-0141)
7. HTTPS required — production only. Plain HTTP gets `403`, never a redirect: a redirect built
   from `Host` goes wherever the client says. Below the probes, so a platform health check without
   `x-forwarded-proto` still passes (`error-envelope-residuals` D-10). The check is `req.secure`
   alone: a forwarded protocol counts only from a hop `TRUST_PROXY` trusts, never from the header
   as sent (`proxy-trust-and-xss-clean` D-01)
8. `globalRateLimiter` — the only app-wide limiter; the rest are attached per route
9. `express.json()` — body parsing. **Nothing above this line reads a request body**: a request
   is counted before it is parsed
10. `cookie-parser` — needed for the refresh-token cookie

A new global middleware is added in `mountHttpPipeline` and nowhere else; one that reads the body
goes below the limiter. No other file under `src/` imports a body or cookie parser, `helmet`
or `cors`, and `architecture.test.ts` fails on one that does.

A query parameter sent twice stays a list, which the route's schema refuses with a 400 (ADR-0138,
which removed `hpp`). So only the validation middleware reads `req.query`, and `req.params` (#424 K43): a
handler takes the validated ones, and `architecture.test.ts` fails on one that reads a raw one. `req.body`
is read by two more, ahead of validation: the limiters, for the address they count, and
`requireJsonObjectBody`.

No middleware rewrites input. Text is stored as sent and encoded where it is rendered: React in
the frontend, `escapeHtml` in each email template. A field that must not hold markup says so in its
Zod schema (ADR-0082, which removed `xss-clean`).

## Rate Limiting

App-wide:

- **Global**: 100 req / 15 min (IP-based), `RATE_LIMIT_GLOBAL_MAX`

Per route (`src/shared/middleware/rate-limiter.ts`):

- **User**: 50 req / 15 min (user ID or IP fallback), `RATE_LIMIT_USER_MAX`
- **Credential**: per user and session per 15 min, on `POST /auth/change-password`, the three
  `/auth/sessions` routes and `POST /memberships/:id/make-owner`, `RATE_LIMIT_USER_MAX`: one session
  never uses up what another needs to end it (ADR-0148)
- **Analytics**: 30 req / 1 min (user ID or IP fallback), `RATE_LIMIT_ANALYTICS_MAX`
- **Switch org**: per 15 min, `RATE_LIMIT_SWITCH_ORG_MAX`, on `POST /auth/switch-org` and `/auth/leave-org` together
- **Email change**: per user per hour, after `authMiddleware` on `POST /auth/change-email`,
  `RATE_LIMIT_EMAIL_CHANGE_USER_MAX`: each request mails an address the caller names. The
  confirmation, `POST /auth/confirm-email-change`, goes through the verify-email per-IP limiter,
  first in its chain (ADR-0099)
- **Invite**: per user per hour, on `POST /organizations/:id/invites` after `authMiddleware` and
  `userRateLimiter`, `RATE_LIMIT_INVITE_USER_MAX`: each invite mails an address the caller names.
  It bounds a user, not an organization or a recipient (ADR-0117)
- **Registration**: per hour, per client IP, first in the `POST /auth/register` chain,
  `RATE_LIMIT_REGISTER_IP_MAX` (ADR-0053)
- **Login**: 50 req / 15 min per client IP, `RATE_LIMIT_LOGIN_MAX`; **refresh and logout**
  together: 50 req / 15 min per client IP, `RATE_LIMIT_AUTH_SESSION_MAX`. Each is first in its
  chain, apart from the other's budget (`api-tooling-residuals` D-08)
- **Password reset** and **email verification**: each keyed both by email and by IP, per hour, but
  15 min for a reset request by email: never longer than a reset link lives
  (`RESET_TOKEN_TTL_MINUTES`), so while a request is refused the newest email still works (ADR-0148).
  The token-submitting routes, `/reset-password` and `/verify-email`, go through the per-IP
  limiter of the route that sent the token, first in their chain
  (`RATE_LIMIT_PASSWORD_RESET_{EMAIL,IP}_MAX`, `RATE_LIMIT_EMAIL_VERIFICATION_{EMAIL,IP}_MAX`)

A limiter keyed by user (`userRateLimiter`, `credentialRateLimiter`, `switchOrgRateLimiter`,
`analyticsRateLimiter`, `emailChangeRateLimiter`, `inviteRateLimiter`) runs
**after** `authMiddleware` on any route that has it: ahead of it there is no `req.user`, and the
request is counted by IP (`register-rate-limiter` D-06). `architecture.test.ts` fails on a router
call that puts one first, and on one in a route no `authMiddleware` covers: login, refresh and
logout shared `userRateLimiter`'s IP fallback until `api-tooling-residuals` D-08. Under Redis, each limiter counts under its own prefix, `rl:<name>:`, set
by `maybeCreateStore(name)`; with one shared prefix the global limiter and an IP fallback counted
the same key (D-07). A new limiter passes a name of its own.

Every key built from the client's address goes through `clientIpKey`: IPv4 whole, an IPv6 client
by its /64, and `::ffff:a.b.c.d` as IPv4 (ADR-0063). `architecture.test.ts` fails on a limiter
that keys on the raw `req.ip` or sets no `keyGenerator`. `req.ip` itself comes from `TRUST_PROXY`,
a whole number of hops (default 1; blank, negative or fractional is refused at startup), and the
server logs the value in use once it listens.

Store: in-memory under `NODE_ENV=test`; everywhere else `RedisOrMemoryStore`, which counts in Redis
while the client is ready, and in the process's memory, per instance, while it is not, or a command
fails or takes over 500 ms (`withinDeadline`), whatever `REDIS_REQUIRED` says. Once one goes unanswered,
the next get 50 ms each until Redis answers: a request sends several in a row (#447 H63). `REDIS_REQUIRED`
decides only whether the API stops after the client's retry budget; the job worker never does (ADR-0142). The switch is logged once
each way, never per request, and limits stop being shared across instances until Redis is back
(twelve-factor TF-12, ADR-0121). That memory holds 50,000 keys per limiter or counter at most, and forgets
the oldest past it (#435 J6). A caller of Redis tests `isRedisReady()`, never `isOpen`, which is
true while the client reconnects; the client queues nothing offline, so a command sent while it is
not ready fails at once. A ready client can still hang or refuse writes, so every command has a
deadline: the limiters' and counters' through `withinDeadline`, and a cache call through
`src/shared/cache/redis-cache.ts`, which never throws (ADR-0123). Only the files
`architecture.test.ts` lists import `redisClient`.

- `DISABLE_RATE_LIMITING=true` disables all limiters (test/fuzzing only). Startup refuses it
  when `NODE_ENV` is `production` or `staging` — see ADR-0036 for the full refused set, which
  covers staging too except `EMAIL_PROVIDER=mailpit`, `ENABLE_DUMMY_ENDPOINTS=true`,
  `DB_SSL_REJECT_UNAUTHORIZED=false` and a localhost `FRONTEND_*_URL`, which staging warns about. A new
  setting for the page of an emailed link goes in `EMAILED_LINKS` (`src/config/frontend-urls.ts`).
  Redis or RabbitMQ in clear text is a warning in production
  (`src/config/connection-warnings.ts`), since a private network makes it right.
  Production refuses an unverified database certificate; staging may opt out, with a warning,
  and `DB_SSL_CA` gives a private CA to trust

## Authentication Flow

1. Client sends `Authorization: Bearer <JWT>` header (a short-lived access token; the refresh
   token travels separately, as an httpOnly cookie scoped to `/api/v1/auth`, so `/auth/refresh`,
   `/auth/logout`, `/auth/switch-org` and `/auth/leave-org` all receive it; ADR-0096)
2. `authMiddleware` validates the token via the `TokenProvider` port
3. The token must carry an organization claim, and the user must hold an active membership in
   that organization — otherwise 401
4. Sets `req.user`, `req.organizationId` and `req.membership`
5. Protected routes use `assertAuthenticated(req)` to narrow the type. A use case that has a role
   rule decides it itself and the handler does not repeat it (#437 J49); a route with no use case
   uses `requireOrgRole`
6. A metric that is not the caller's is not found, whoever's it is: 404, never 403 (ADR-0140). A
   feature that acts on another's metric asks `MetricAccessPort`

A password reset or change revokes every refresh token the user has, in the transaction that
writes the new hash; a change then issues the session making it a new one (ADR-0097). A new code
path that sets a password does the same, through `RefreshTokenRepository.revokeAllForUser`, and
saves it through `UserRepository.save` inside that transaction, which bumps the user's password
version. Every refresh token carries the version of the password its session was opened with, and
the access token carries it as `pv`; a refresh, and an organization switch, refuse a stale one, so
a session saved after the revocation still ends (ADR-0109). A new path that issues a refresh token
stamps the version it verified: `IssueRefreshToken` requires it. Access tokens already issued live
out `ACCESS_TOKEN_TTL_SEC`. A reset, like a change, ends every reset link the user has: it spends
its own and voids the rest in one statement, `spendVoidingOthers` (ADR-0117). A new path that issues
a reset or verification link takes the user's row with `findByIdForUpdate` before it voids the
earlier ones, as `prepareInTransaction` does: without the lock two requests at once each leave a
working link, and in the other order it deadlocks with a confirmed email change (#392, #415).

Logout answers 500 and keeps the cookie when it could not end the session (#435 J3): a path that ends
one never reports a failure as done.

A session's family rotates and ends one at a time (ADR-0124): `findByTokenHashForUpdate` and
`revokeFamily` each take the family's lock before they read its rows, so an ended family holds no token
that refreshes. A new path that rotates or ends a family goes through them, and takes no other lock
first.

A session ends after `REFRESH_TOKEN_TTL_DAYS` unused (14), or `SESSION_MAX_DAYS` after its sign-in
(30), however much it is used (ADR-0130). The sign-in is the issue date of its family's first token,
`familyStartedAt`: a path that continues a family passes that date with the family's id, and one that
verified a password starts a new family. A cleanup of old token rows deletes whole ended families,
never the first rows of a live one.

A user lists their open sessions and ends one, or all the others, with their current password
(ADR-0131): `GET /auth/sessions`, `POST /auth/sessions/{id}/end`, `POST /auth/sessions/end-others`. A
session's id is its family's, and the list returns no token, hash or address. The caller's own is the
one of the refresh cookie, which is only looked up there. Ending several takes one `revokeFamily` per
transaction, never one `UPDATE`, which misses a token a refresh is issuing. Another user's id answers
the 404 of an unknown one. An ended session's access token lives out its TTL, as after every other
ending.

Inviting is the one route the base gates on a verified address: `POST /organizations/:id/invites`
runs `requireVerifiedEmail` after `authMiddleware` and the per-user limiter, because it emails an
address the caller names. The invite email names no organization, whose name is the inviter's
username, so nothing the inviter wrote reaches that address. A username is a handle
(`USERNAME_RULE`): registration checks it, and a profile save checks it only when the name changes
(ADR-0101). Every other route leaves the gate to forks (ADR-0018).

An invite works only while its sender could still send it (ADR-0144). It records them and the `pv` of the
session that sent it, and `AcceptInvite` checks both, and their role, after the spend. A removal deletes the
invites the person sent and the one to their own address, and a change to a role that may not invite deletes
the ones they sent, each before it writes the membership. A new path that ends a membership or a role does the
same. Who may invite is `canInvite` (`Membership.ts`), nowhere else. The same people list the invites that wait
and may cancel any of them, whoever sent it (ADR-0152): `GET /organizations/{id}/invites` returns no token or
hash, and leaves out one that could no longer be accepted, by the rule `AcceptInvite` uses,
`OrganizationInvite.senderMayStillInvite`. `DELETE /invites/{id}` answers another organization's invite as an
unknown one.

An organization keeps at least one owner, and may have several (ADR-0154). An owner makes a member one
at `POST /memberships/:id/make-owner`, with their current password, and every owner is told by email.
A role change, a removal and that route take `findOwnersForUpdate` first in their transaction, which
locks the owners' rows, refuse a caller who is no longer among them, and only then read the membership,
so two owners who act on each other at once go one after the other (#389). A new path that adds,
demotes, removes or replaces an owner does the same.

Anyone but the last owner may leave by themselves (ADR-0155): `POST /auth/leave-org`, with the refresh cookie as
well as the access token, and no password. The body names the organization, which must be the open one. The
membership ends in the rotation of that session, through `RotateRefreshToken`'s `moveOut`, and the session goes
on in the organization a sign-in would open.

Nobody can sign in without an organization. A removal from the last one a person has, and a leave, make them a
new one in their transaction, with their row locked first, through `createOwnOrganization`, as registration
does. Both end the membership through `endMembership`, which does that and deletes the invites, and a new path
that ends one does the same.

An organization switch needs both the access token and the session's refresh cookie: it rotates
that cookie through `RotateRefreshToken`, in its family, into the new organization, refusing one
that is not the caller's without revoking it, and ends no other session (ADR-0120). An access token
alone mints no session: a new route that issues a refresh token rotates the one it is sent, or
verifies a credential, as login does.

A credential changes only through its own route, which asks for the current password through
`ConfirmCurrentPassword`: `POST /auth/change-password` and `POST /auth/change-email`;
`PUT /auth/profile` refuses `password` and `email` (ADR-0098). A wrong current password is a 400 on `currentPassword`, never a 401. Wrong
guesses are bounded per user and session by `credentialAttemptCounter`
(`auth:credential-attempts:<userId>:<sessionId>`, 5
in 15 minutes, apart from the login lockout): `ConfirmCurrentPassword` reserves each attempt
before it compares, and past the limit refuses with a `TooManyAttemptsError`, which the error
handler answers 429 with `Retry-After`, so parallel guesses cannot outrun it (ADR-0116). A new
credential route goes through both, and through `credentialRateLimiter`.

An access token names its session in `sid`, its token family's id (ADR-0148). It is read as
`req.sessionId`, for counting only: it grants nothing and nothing checks that the session is open. A
token signed before it has none, and is counted per user. A new path that signs a token passes the id
of the session it opens or continues to `accessTokenPayload`, which requires it. Nothing that a user
needs to end a session may be counted per user alone.

Sign-in is bounded per address by the login lockout (`auth:lockout:<hashEmail>`, 5 in 15 minutes,
ADR-0032) the same way: `LoginUser` reserves each attempt through `LoginAttemptsPort` before it
looks the address up, and past the limit refuses with a `TooManyAttemptsError`, answered 429 with
`Retry-After`, so parallel guesses cannot outrun it (#386, ADR-0116). No controller counts an
attempt: a new path that checks a password reserves through its port first. An unknown address is counted like a real one, and costs a bcrypt comparison against a dummy hash, so
its answer takes as long as a wrong password's (ADR-0111). Registration and `POST /auth/change-email`
do say that an address is in use, with a 409: a known gap, accepted for both (`SECURITY.md`, ADR-0099). `LoginUser` clears the
count once the password is verified, before the membership check, and `ResetPassword` once a reset has
committed (ADR-0148). A counter's key is created with
its expiry (`SET … EX NX`) before it is counted, and a key found without one is given one, so a count
never outlives its window (#317 Y5). Forgot-password answers before it looks the address up, and does
its work through `runInBackground`, reported to Sentry if it fails (ADR-0111). While Redis is not
ready, errors, or takes over 500 ms, both counters count in memory, per instance, and still refuse
past the limit; the switch is logged once. Under `DISABLE_RATE_LIMITING` they let such an attempt
through uncounted instead, for the contract run (ADR-0121).

An email change waits for the new address to confirm it (ADR-0099): the pending row keeps both
addresses, the link's token is minted by its job and stored only as a hash, and confirming spends
it with one conditional update, marks the address verified and spends the user's verification and
reset links. The pending row carries the version of the password it was asked for with, and confirming
compares it with the user's under the user's row lock (ADR-0125), so none outlives a change or reset. The
old address is told, naming the new one masked. A password change or reset
cancels a pending change first in its transaction, and tells the account's address after it
commits. `UserRepository.save` writes only the fields the entity's methods changed, so a use case
that read the user before another request changed it never writes the old value back; a new
token that sets a credential is spent by a conditional update, as the reset token is
(`credential-changes` D-11). Invite and verification links are spent the same way, in the
transaction that acts on them, and a false spend rolls it back (ADR-0117): an accept whose invite
a re-invite deleted creates no membership. A link's spend names the row and requires it unspent
and unexpired, never `UPDATE … WHERE id` alone.

## Sensitive Data Handling

- A `pre-commit` hook refuses any staged `.env*` path other than `*.example`. It inspects the
  **staged set**, so it holds however the files were added. Bypass with `git commit --no-verify`
  only when the file genuinely belongs in the repo.

- Env vars and log metadata whose **key** matches
  `/password|secret|authorization|cookie|bearer|otlp_headers|(token|key|certificate|url|dsn)$/i` are masked as
  `***REDACTED***`. The first six terms match anywhere in the key (so `passwordHash` and
  `set-cookie` are caught); the rest are suffix-anchored. Single source:
  `src/config/sensitive-keys.ts`
- The logger masks metadata before it formats the message, so a `%j` or `%o` token prints the
  masked copy. Metadata nested deeper than five levels is written as `[Truncated]`, never passed
  through (ADR-0059)
- Sentry starts in one place, `initSentry` (`src/utils/sentry-init.ts`), which the server and the
  worker both call; `architecture.test.ts` fails on another `Sentry.init`. A report from queue
  code goes through `reportError`, tagged with ids only: a queue, a channel, a message id, a
  reason (ADR-0103)
- What Sentry collects on its own is set by `SENTRY_DATA_COLLECTION` in `src/utils/sentry-scrub.ts`:
  every category of `@sentry/node` 11's `dataCollection`, named and off (ADR-0071). An unnamed one
  is on, bound query parameters included, so a new category the SDK adds is named there too:
  typecheck fails until it is (`ExhaustiveDataCollection`, #307). `Sentry.init` pins
  `traceLifecycle: "stream"`, and leaves capturing a server error to `errorHandler`
  (`expressIntegration({ shouldHandleError: false })`): the integration would capture at the throw
  and send a domain error, a 4xx, as a 5xx
- Everything Sentry would send passes through `src/utils/sentry-scrub.ts` first: events through
  `scrubSentryEvent`, streamed spans, logs and metrics through their own hooks, since none
  reaches `beforeSend`. `Sentry.init` spreads `SENTRY_SCRUB_HOOKS`, so a new hook goes in that object; a
  test runs it through the real SDK. The app sends no logs or metrics, and their hooks are set anyway. The scrubber
  masks credential headers, drops cookies, and applies the key pattern to the body, `extra`,
  `contexts`, `tags`, breadcrumb data, span and log attributes. It cuts the query string and the
  `user:password@` from the request URL and from any URL in a header, a breadcrumb or a span,
  reduces `user` to its id, and drops the client address. A network address is judged by its
  value, not its name: an attribute holding one is dropped, and in free text, in a URL's host and
  in a context it becomes `[address]`. Free text (exception messages, the transaction name,
  `logentry`, breadcrumbs, and every string of the body, `extra` and `contexts`, #317 Y2) loses
  email addresses, JWTs, bearer tokens, query strings and the
  userinfo of a URL of any scheme by pattern; it does **not** lose a name or any other detail a
  message holds, so do not put one in an error message. A database span keeps its operation and
  never its statement, as its name or as the segment name of any span (#317 Y1). Span attributes, and the root span's on an error event, pass an allowlist
  by name (`SPAN_ATTRIBUTE_ALLOWED`, ADR-0091): a new attribute is dropped until it is added there.
  `server_name` loses an address in any spelling, `ip-10-0-0-5.internal` included (#317 X13).
  Each hook is guarded: an event, a log or a metric whose scrubber throws
  is dropped, and a span, which the SDK would send raw, goes out as `[scrub failed]` with no
  attributes
- Never log passwords, tokens, or PII
- Redaction is by key and does not scan message text, so nothing personal is ever interpolated
  into a log message. Name a person by user id; where there is no user, name an email address by
  `hashEmail` (`src/utils/email-hash.ts`), as the login lockout and the rate limiters do. Name a
  client only through `logClient` (`src/utils/client-ip.ts`): in a field, as the limiters key it
  (IPv4 whole, IPv6 by its /64), and `[unparsed]` for what is not an address. Never the raw
  address, never the user agent (#317 Y3). A limiter line has a fixed message and carries a user
  id, that hash or the client in its metadata, and a test trips every limiter to prove it;
  `architecture.test.ts` fails on a logger call that reads `req.ip`, a user agent or a forwarded
  header other than through `logClient`.
  A lockout or limiter key names an address the same way: it holds `hashEmail`, never the address, and `architecture.test.ts` fails on a limiter key that does otherwise (ADR-0032)
- Traces and metrics go out through a gate of their own (ADR-0150), since none reaches Sentry's hooks. A trace attribute
  leaves only if `SPAN_ATTRIBUTES` (`src/telemetry/scrubbing-exporter.ts`) names it, and a metric is split only by
  `METRIC_ATTRIBUTES` (`src/telemetry/metric-views.ts`): never add one that a caller writes or that has a value per user.
  No URL, path, SQL, address, user id or error message is on either list. No `traceparent` is read or sent, so a caller
  can't choose a trace's id or have a request recorded. `docs/reference/telemetry.md` holds both lists, and a test keeps it so
- A cache key is never written to a log either: a cursor key holds the user's search text. Name the
  entry with `cacheEntryName(key)` (`src/utils/cache-entry-name.ts`), which gives its namespace and
  a short hash, and log how many keys an invalidation deleted, not which
- A line about a rejected request says which field and which rule, not what was sent. A failed
  validation is logged through `describeZodIssues` (field and Zod issue code); Zod's messages, which
  repeat the input, go to the client only. A parser or routing error is logged by its `type`
- A startup error about a connection URL names the variable and the reason, never the URL: it is
  printed by `console.error` and again by Node, and neither is redacted. `DB_LOGGING=true` writes
  SQL with the values of its `WHERE` clauses, so startup refuses it in production and staging
  (ADR-0036); it is for a developer's own machine
- An error may be passed to the logger: it is reduced to an allowlist of its fields before anything
  is written (`name`, `code`, `statusCode` and the like, plus `db.code`, `db.constraint`,
  `db.table`), so a database error's SQL and bound values never reach the log (ADR-0059). That
  holds wherever the error sits: as an argument, or nested in a metadata object or an array. Do not
  attach context to an error to get it logged; pass it by name in a metadata object. A database
  error's message can quote a submitted value, so what it quotes becomes `"[value]"` in the
  message, the stack and Sentry (`src/utils/mask-quoted-values.ts`); the SQLSTATE and the
  constraint, table and column names stay in `db`. It covers the driver's own error as well as
  Sequelize's, and in Sentry a linked error that repeats the message (#389). That masking needs the error itself: pass
  `{ error }`, never `error.message` as a string, which it never sees, and put an error's text into
  a message only through `loggableErrorMessage` (log-and-ci-leaks D-01). `architecture.test.ts`
  fails on `x instanceof Error ? x.message` anywhere, and on a logger call whose arguments read
  a `.message` (#317 Y4). The masking covers a database error's quoted values; any other error's
  message is written as it is, so an error built from input must not quote it
- An email address in a URL's path is `[email]` in Sentry and in the access log
  (`src/utils/mask-emails.ts`): an unmatched route's path keeps what was sent
- `EMAIL_PROVIDER=console` logs every email body, tokens included. Startup refuses it unless
  `NODE_ENV` is `development` or `test` (ADR-0049). Email adapters never log the recipient.
- `EMAIL_PROVIDER=mailpit` sends every email, tokens included, to a local catcher. Startup
  refuses it when `NODE_ENV=production` (ADR-0048); staging may use it. `MAILPIT_URL` holds no login:
  `fetch` quotes one whole in its error, so startup refuses it (#435 J5).
- A provider's error text never goes into an error or a log: it can repeat what it was sent. Keep its
  code and status, as `ResendEmailSender` does, and check that its library prints nothing itself (#422)
- Passwords hashed with bcrypt via `PasswordHasher` port

## Security CI Pipeline

- `npm run test:unit:security-framework` — framework validation tests
- `npm run security:delta:check` — dependency vulnerability delta analysis
- `npm run security:gate:evaluate` — evaluates the gate policy. "Soft" means only
  Critical/High findings trip it, **not** that it is non-blocking: the `Security Delta
Checks` job re-raises a failed gate (`exit 1`), and the `Unit Tests`, `Integration Tests` and
  `contract_local` jobs each depend on that job, so a tripped gate stops the pipeline. The
  `Unit & Integration Tests` gate needs both suites (ADR-0081). It passes only when a scan ran and
  every finding was judged (#506): an answer of `npm audit` that is no scan, a report or a policy
  without its lists, and a severity or a status the policy does not name all fail it. A new check
  that reads a tool's output says how it tells "nothing found" from "did not run"
- A High with no fix yet passes only with an entry in `docs/reference/security/accepted-findings.json`: one advisory in one
  package, for at most 90 days (ADR-0163). Never add an entry, or give one new dates, unless the owner has approved that
  entry. `security-exceptions-policy.md` has its fields. A Critical always blocks
- A workflow sets a secret on the step that uses it, never on a job or the workflow, and pins an action by its
  full commit with its version in a comment (ADR-0145). `ci-workflow-shape.test.ts` holds the list of steps
  and their secrets: a new one is added there. A job a pull request runs reads none, since a run from a fork
  or from Dependabot has none
- Security framework + gate policy: `docs/reference/security/`
- Dated audit runs: `docs/internal/audits/security/`. How to run one, and what of it may be public:
  `docs/how-to/security/run-a-security-audit.md`
- Release SOP: `docs/how-to/security/release-delta-sop.md`
