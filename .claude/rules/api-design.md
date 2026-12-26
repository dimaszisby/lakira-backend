---
paths:
  - "src/features/**/http/**"
  - "src/shared/middleware/**"
---

# API Design Patterns

## Route Definition

Each feature owns its Express router via a factory function:

```typescript
function createMyRouter(feature: MyFeature): Router {
  const controller = createMyController(feature);
  const router = Router();
  router.use(authMiddleware);
  router.post(
    "/",
    userRateLimiter,
    requireJsonObjectBody(),
    validate(createSchema),
    controller.create,
  );
  router.all("/", methodNotAllowed(["POST", "GET"]));
  return router;
}
```

Export the factory, not an instance: `src/app.ts` calls `createMyRouter(feature)` at mount time,
and importing a feature must construct nothing (ADR-0045, ADR-0072).

## Middleware Pipeline Order

1. `authMiddleware` — JWT authentication and org membership (sets `req.user`, `req.organizationId`,
   `req.membership`); usually `router.use(authMiddleware)` so it runs before anything else
2. Per-route rate limiter where needed (e.g. `userRateLimiter`)
3. `requireJsonObjectBody()` — for routes that take a JSON body
4. `validate(schema)` — Zod validation
5. Controller handler (wrapped in `catchAsync()`)
6. `methodNotAllowed([...methods])` — 405 for unsupported methods
7. App-level `notFoundHandler` — JSON 404 for any route nothing matched
8. Global `errorHandler` — catches all thrown errors; framework client errors (oversized body,
   bad charset, undecodable path parameter) keep their 4xx instead of becoming a 500

## Request Types

- `AuthRequest` (`src/types/request.context.ts`) extends Express Request with `user?: UserDomain`,
  `organizationId?` and `membership?`. `validated?: unknown` is added to every Express `Request` in
  `src/types/express-aug.d.ts`
- Always use `assertAuthenticated(req)` from `src/utils/auth-guards.ts` to narrow `req.user`
- Access validated data from `req.validated`, not `req.body` / `req.query` / `req.params`

## Response Format

**Success** — return it. Use `successResponse()` from `src/utils/response-formatter.ts`:

```json
{ "status": "success", "message": "...", "data": { ... }, "success": true }
```

**Errors** — throw them. Domain and application code throws a `DomainError` subclass
(`ValidationError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`);
HTTP-facing infrastructure code may `throw new AppError(message, statusCode)`. The global
`errorHandler` maps a kind to its status and renders the single envelope through `sendError()` in
`src/shared/utils/error-envelope.ts`. Do not hand-format an error body in a controller.

```json
// 4xx — the caller's fault
{ "status": "fail", "message": "...", "errors": [{ "field": "body.name", "message": "..." }] }

// 5xx — ours; the message is replaced with "Something went wrong!" except in development and test
{ "status": "error", "message": "..." }
```

`status` is always derived from the status code, never passed in. `errors` appears only where
there is field-level detail, and `field` is a dotted path (`"body.name"`), never an array of
segments. This is what the OpenAPI `BadRequestError` component documents.

Rate limits answer the same way: `429 {"status": "fail", "message": "..."}` with the `RateLimit-*`
headers. A new limiter goes in `src/shared/middleware/rate-limiter.ts` and spreads
`limitExceeded(message, logLine)` into its options; it never sets its own `message` or `handler`
(ADR-0057). The one body outside the envelope is the readiness probe's
`503 {"status": "degraded", "checks": {...}}`, which is a probe document, not an error.

There is no `errorResponse()` helper: throw, and let `errorHandler` answer.

## Response caching

- A cache key generator reads the request through `pickValidated(schema)(req)` — the value the
  handler queries with — never raw `req.query`. Express nests `?filter[name]=x` as
  `req.query.filter.name`, so a key built from `req.query["filter[name]"]` silently drops the
  filter (audit R2; kit `list-cache-key-filters`). Every field that changes the result is a
  segment. Examples: `src/features/public/metric/infrastructure/http/cache-keys.ts`,
  `…/metric-settings/infrastructure/http/cache-keys.ts`
- A single resource's key (`metric:`, `category:`, `metricSetting:`) is spelled by one function in
  the feature's `application/cache.constants.ts`, and the route's key generator and every
  invalidation call it. Spelled twice, the category invalidation left out the organization, and
  an updated or deleted category was served from the cache for ten minutes
  (`api-tooling-residuals` D-03, register row B-90)
- Keys are tenant-scoped through `buildCursorCacheKey` (ADR-0035), which requires an
  organization: a key generator calls `assertAuthenticated(req)` first, and its throw makes
  `cacheMiddleware` skip the cache (`architecture-boundaries` D-03). Bump the feature's
  `*_CURSOR_VERSION` when a key's meaning changes, so entries written under the old key are never
  read. It encodes every string segment, so free text cannot stand for another segment, a
  search for `_` is not the empty sentinel, and `*` never reaches a key; an id or a number comes
  out unchanged, so an invalidation pattern naming one still matches (ADR-0075). The metric-log
  keys are in `…/metric-log/infrastructure/http/cache-keys.ts`; a single resource's key names
  every value the handler checks it against, as the single-log key names its metric
- A list's `after` cursor is declared once, with `defineListCursor`
  (`src/shared/utils/list-cursor.ts`), in the list's `infrastructure/<list>-cursor.ts`, beside `http/`
  and `persistence/`, which both read it (ADR-0139): its sorts, the fields a cursor carries and their kinds, and the field each sort pages by. The schema
  takes `after` through `zListCursor(codec)`, which answers 400 "Invalid cursor" for anything the
  codec does not decode, and the repository decodes the string with the same codec. A bare
  `JSON.parse` of a cursor put a hand-made id or date into the SQL and answered 500 (ADR-0112)
- A list's `includeTotal` is `zStrictBooleanQuery` from `src/constants/zod/zod-rules.ts`: only
  `true` or `false`. `z.coerce.boolean()` reads `"false"` as true; never use it for a query value
- An integer query parameter (`limit`, `page`) is `zQueryInteger({ min, max })`: digits only.
  `z.coerce.number()` reads `"0x10"` as 16 and `"1e1"` as 10; never use it for a query value
  (ADR-0118). A number that need not be whole (`filter[logValue]`) is `zQueryNumber({ min })` (ADR-0136)
- `cacheMiddleware` stores a response only when its status is 200, because a hit is always
  replayed as a 200. Errors are never cached (audit S1: a 404 was stored and came back as a 200).
  Do not put it on a route whose success status is anything else
- One cache layer per route: do not wrap a route in `cacheMiddleware` when its repository already
  caches (metric-category's list, through `CachedMetricCategoryRepository`). Writes invalidate the
  list namespace as `cursor:<feature>:v*:<user>:org:<org>:*`
- A write clears every cached answer that shows what it changed, another feature's included, through
  a port that `src/composition/` fills. A category update or delete clears the user's metric lists
  and details with its own (#424 K45), as a settings or log write clears its metric's. A metric write
  clears through `ClearMetricCaches`, which lists what each kind of write changes: its category's
  count, its settings, its logs, its charts (#437). One that changes a category's count clears every
  metric's detail, since each carries its category with that count (#491). A new cached answer that
  shows a metric is added there. The dashboard needs no clear for a metric, its settings or its
  category: its key carries when each was written
- A cache never changes an answer (ADR-0123). Every cache call goes through
  `src/shared/cache/redis-cache.ts`, which gives each command 500 ms (a read or a store 50 ms, once
  Redis has gone silent) and never throws: a failure is
  a miss, or nothing stored or deleted. A computed answer is stored after it is returned, through
  `runInBackground`. A write clears after its transaction commits, never inside it, and an
  invalidator never rethrows: the write has succeeded, and a 500 would invite a retry that writes
  again

## HTTP Status Codes

- **200**: Successful GET/PUT/DELETE
- **201**: Resource created (POST)
- **304**: The client's `If-None-Match` matched. Express answers it on any GET, so the spec generator adds
  it to every one, the probes included (ADR-0118)
- **400**: Validation error, malformed JSON. The spec generator adds it to every operation but
  the `Health` probes, since `express.json` reads a body sent to any of them (ADR-0118)
- **401**: Missing or invalid JWT
- **404**: Resource not found
- **405**: Method not allowed
- **409**: Conflict (duplicate unique constraint)
- **413**: Request body larger than `REQUEST_BODY_LIMIT`
- **415**: Unsupported request charset or content encoding. The spec generator adds 413 and 415
  to every operation but the `Health` probes, a body or not: `express.json` reads a body sent to
  an operation that declares none (`openapi-contract-polish` D-03, ADR-0118). A `registerPath`
  call never writes them
- **429**: Rate limit exceeded. The spec generator adds this response to every operation
  (`getOpenApiDocumentation`), so a `registerPath` call writes a 429 only when the route has a
  limiter of its own and the text should name it. The `Health` probes are the exception: they run
  ahead of the limiter (D-01)
- **500**: Internal server error. The spec generator adds it to every operation, the probes
  included. The production HTTPS 403 is stated once, in the document's description, not per
  operation (ADR-0118)

A response header a client depends on is declared in the spec from the shared components in
`src/lib/openapi/openapi-config.ts` (`components.headers`): a route that sets or clears the
refresh cookie, or sends an `ETag`, points at one with `$ref`. A header marked `required` must be
on every response of that status, or the contract gate fails. A route that writes its own
304 documents it with no body, and the `If-None-Match` request header that produces it.

What one operation alone can answer (a 403, 404 or 409 its use case throws) is written in its `registerPath`
by hand. An integration test that gets a status its operation does not list fails, whatever it asserts (`jest.setup.ts`, ADR-0118).

## Error Handling

- Domain and application code throws a `DomainError` subclass, which says what went wrong, not
  which status to answer (ADR-0068); lint refuses `AppError` there. Middleware, controllers and
  other infrastructure may throw `AppError(message, statusCode)`
- Async handlers must be wrapped with `catchAsync()` from `src/utils/catch-async.ts`
- Global `errorHandler` dispatches: `ZodError` → 400, `AppError` → its status, `DomainError` → by
  kind (`validation` 400, `unauthorized` 401, `forbidden` 403, `not_found` 404, `conflict` 409),
  `UniqueConstraintError` → 409
- Development and test: the real message, and in development the stack trace; staging and
  production: a 5xx message is replaced with "Something went wrong!" (`error-envelope-residuals`
  D-10)

## Body Enforcement

- `requireJsonObjectBody` middleware rejects scalar payloads on POST/PUT/PATCH (must be plain object)
