# Security P3 findings of the 2026-11-14 audit — Checklist

## Phase 1 — PR 1, auth inputs and timing (`fix/317-auth-inputs-and-timing`)

- [x] `src/features/shared/auth/infrastructure/http/attemptCounter.ts` — `SET key 0 EX ttl NX`
      before `INCR`; `set` on `LockoutRedisClient`
- [x] `src/features/shared/auth/infrastructure/http/controller.ts` — refresh refuses a cookie that
      is not a string with 401; logout does not pass one on
- [x] `src/features/shared/auth/application/use-cases/LoginUser.ts` — a dummy comparison for an
      unknown address
- [x] `controller.ts` forgot-password — answers, then runs the use case through `runInBackground`
- [x] `src/shared/constants/credential-rules.ts` — the email and new-password limits; `zEmail`,
      `zNewPassword` in `zod-rules.ts`, used by register, change-password and reset
- [x] ADR for D-03 and D-04; OpenAPI regenerated

## Phase 2 — PR 2, list cursors (`fix/317-list-cursors`)

- [x] A cursor codec per list, checked in each list's schema through one helper:
      `defineListCursor` (`src/shared/utils/list-cursor.ts`), `infrastructure/http/<list>-cursor.ts`
      for each list, `zListCursor` in `zod-rules.ts`
- [x] The four repositories decode with their list's codec; they take the string, not the decoded
      cursor (D-05)
- [x] ADR-0112: a list cursor is decoded and checked at the edge

## Phase 3 — PR 3, the client and errors in logs (`fix/317-client-and-errors-in-logs`)

- [x] One helper names the client in a log line: `logClient` in `src/utils/client-ip.ts`, where
      `clientIpKey` moved; `RotateRefreshToken` and every limiter in `rate-limiter.ts` use it
- [x] The cache log, `RabbitMQConnection` and both mail senders pass the error
- [x] `architecture.test.ts` rules for both: no logger call reads a raw client; no
      `instanceof Error ? x.message`; no logger call reads a `.message`

## Phase 4 — PR 4, Sentry and config (`fix/317-sentry-and-config`)

- [x] `sentry-scrub.ts` — the segment name, `scrubText` on body, `extra` and `contexts`, a metric
      hook, `server_name`
- [x] `src/config/config.cjs` — one lower-casing read of `DB_SSL_REJECT_UNAUTHORIZED`
- [x] `SECURITY.md` — the CORS spelling line removed (origins are reduced by `bareOrigin`,
      ADR-0088)

## Discovered

- [x] Found: the application layer may not import `@/utils/client-ip.js`, and `clientIpKey` needs
      `node:net` → in scope, Phase 3: one named entry on `APPLICATION_IMPORTS`, with its reason
- [x] Found: `logClient` passed text that is not an address through, from a forwarded header
      taken as sent (PR 3 review L1) → in scope, Phase 3: `[unparsed]`
- [x] Found: the Y4 check read parentheses inside strings, and nothing guarded Y3 (PR 3 review M1)
      → in scope, Phase 3
- [x] Found: an error that is not a database error keeps its message as written, so one quoting
      input reaches the log (PR 3 review L2; e.g. a `MAILPIT_URL` with credentials, operator-set
      and refused in production) → out of scope: recorded in `.claude/rules/security.md`; the
      dated run decides whether it needs an issue

- [x] Found: the plan's "repositories take the decoded cursor" changes each list's query type and
      cache key for no gain → in scope, Phase 2: decoded twice with one codec (D-05)
- [x] Found: year 0 and stray base64url characters passed a first codec (review M1, L4) → in
      scope, Phase 2
- [x] Found: the spec's `after` and the Schemathesis hook did not know a cursor answers 400 → in
      scope, Phase 2
- [x] Found: the spec let a category's `color` and `icon` hold a NUL byte, which the API has
      refused since #397, and the contract run sent one as valid → in scope, Phase 2: a
      `pattern` on both (ADR-0104)
- [x] Found: the first push of PR 2 left the hook change out of the commit, so CI ran the old
      hook → fixed by a second commit

- [x] Found: the contract hook's register password could exceed 72 bytes as generated → in scope,
      Phase 1 (`tests/contract/hooks/seeded_ids.py`)
- [x] Found: the forgot-password work's failure left Sentry once it no longer answered 500 (review
      L3) → in scope, Phase 1: reported through `reportError`

## Acceptance

- [x] AC-Y5, AC-Y8, AC-Y9, AC-Y10 — PR 1: `loginLockout.test.ts`, `credentialAttempts.test.ts`,
      `auth-refresh.test.ts`, `LoginUser.test.ts`, `controller.test.ts`, `auth-password-reset.test.ts`,
      `credential-rules.test.ts`, `auth-credential-limits.test.ts`
- [x] AC-Y12 — PR 2: `list-cursors.test.ts`, `list-cursor.test.ts`, the metric-settings `schema.zod.test.ts`
- [x] AC-Y3, AC-Y4 — PR 3: `rate-limiter.envelope.test.ts`, `RotateRefreshToken.test.ts`, `client-ip.test.ts`, the four Y4 site tests, `architecture.test.ts` › "an error reaches the logger as the object"
- [x] AC-Y1, AC-Y2, AC-X13, AC-X1, AC-CORS — PR 4: `sentry-scrub.test.ts` (the #317 Y1, Y2 and X13
      blocks), `sentry-hooks.sdk.test.ts` ("a database span that is its own segment"),
      `config-cjs-tls.test.ts`; AC-CORS by the line's removal

## Gates

Per pull request:

- [ ] typecheck
- [ ] lint
- [ ] format
- [ ] tests
- [ ] build
- [ ] OpenAPI — PRs 1 and 2
- [ ] security delta — only if a dependency changes
