---
paths:
  - "src/features/**"
  - "src/infrastructure/**"
  - "src/shared/**"
---

# Architecture — Feature-Slice DDD

## Feature Structure

Every feature in `src/features/` follows this layered structure:

```
features/{name}/
├── domain/
│   ├── entities/        # Domain entities (private constructor + static factory)
│   └── repositories/    # Repository interfaces (ports)
├── application/
│   ├── use-cases/       # Write operations (commands)
│   ├── queries/         # Read operations
│   └── ports/           # External service interfaces (TokenProvider, PasswordHasher)
├── infrastructure/
│   ├── http/            # router.ts, controller.ts, dto.ts, schema.zod.ts
│   ├── persistence/     # XRepositorySequelize, Sequelize models
│   ├── providers/       # Port implementations (JwtTokenProvider, BcryptPasswordHasher)
│   └── mappers/         # XMapper with toDomain(); a repository writes a row's fields itself
├── feature.ts           # buildXFeature() — manual DI wiring
├── index.ts             # Router factories, for src/app.ts only
└── public.ts            # What other features may import
```

## Dependency Rules

- **Domain layer** has zero infrastructure imports — only pure types and interfaces. It imports
  no application code either: an import with an `application` path segment is rejected in
  `domain/` (ADR-0058, decision 6). A type both layers need is declared in the domain; the
  transaction handle a repository accepts is `PersistenceTransaction` from
  `@/shared/domain/PersistenceTransaction.js`, and nothing else declares it
- **Application layer** depends on domain only, uses port interfaces for external concerns. A use
  case's or query's `execute` takes one argument, an object of named fields or a lone value:
  `execute(userId, organizationId, id)` compiles with two of them swapped (`architecture.test.ts`,
  #446). Handed no user, it throws `UnauthorizedError`
- **Neither inner layer speaks HTTP.** Domain and application code throws a `DomainError` subclass
  from `@/shared/domain/errors/DomainError.js` (`ValidationError`, `UnauthorizedError`,
  `ForbiddenError`, `NotFoundError`, `ConflictError`, and `TooManyAttemptsError`, which carries
  its `Retry-After`), never `AppError`, which carries a status code, and never a plain `Error`,
  which answers 500 (`architecture.test.ts` fails on one in a `domain/`, #320 Y46).
  `src/shared/middleware/error.ts` maps the kind to a status. Lint refuses an `AppError`
  import in `domain/` and `application/`, in features and in `src/shared` (ADR-0068), and in
  any `infrastructure/persistence/`: a repository throws `NotFoundError` or `ConflictError` too,
  and a plain `Error` for a broken invariant (#375 Z42), which `architecture.test.ts` lists. A row
  that is gone is a `NotFoundError`, also when it goes between the write and the read after it:
  reload through `reloadRow` (`src/shared/infrastructure/persistence/`, #424 K44). Code that
  reacts to an error reads its kind, never a status
- Both are lint-enforced (ADR-0058, ADR-0074), in every file under `src/` whatever its
  extension. `domain/` and `application/` import **only from a list** in `eslint.config.mjs`
  (`DOMAIN_IMPORTS`, `APPLICATION_IMPORTS`): `node:crypto`, the shared kernel, shared constants,
  `@/types/domain/`, `@/constants/zod/zod-messages.js`, `@/shared/utils/text-validation.js`, another
  feature's `contract.ts` (never its `public.ts`), and for the application the logger, `client-ip`,
  `date-io`, cache keys, `envManager` and `app-name`. No third-party package. A relative path is
  judged by where it lands (ADR-0078): into the file's own layer, the application into its
  feature's domain, or onto the list. An import with an `infrastructure` path segment is rejected
  too, relative ones included. A new entry on a list needs a reason.
  `src/shared/{domain,application}` and `src/types/domain` take the same lists, and
  `src/shared/constants` takes the domain's (#320 Y42). Each single file on a list, such as the
  logger, takes the domain's too, unless `LEAF_MODULE_IMPORTS` names what it imports
  (ADR-0139). What to use instead:
  - a use case declares its own input type; it does not take a DTO type from `infrastructure/http/`
  - a queue handler takes `IncomingMessage` from `@/shared/application/ports/MessageHandlerPort.js`
  - exchange and routing-key names come from `@/shared/application/messaging/job-routes.js`
- **Outside `src/features/`, a feature is entered by one door per purpose** (ADR-0058,
  ADR-0074): `src/app.ts` through its `index.ts`; `src/composition/` through `feature.ts` or
  `public.ts`; `src/infrastructure/db/` through one model file;
  `src/lib/openapi/` through one `http/schema.zod` file. Every other file under `src/` imports no
  feature, `public.ts` included: a type that needs a feature's type lives in a feature. Within
  features, the frozen model exception names its three files
- **One spelling per module** (ADR-0074, ADR-0078): an `@/` path with a `.` or `..` segment or a
  doubled slash, or one starting `src/`, is rejected; it hid which feature it reached. `@/` is the
  only prefix: `@utils/` and `@config/` are refused, since the build never rewrote them (ADR-0092).
  `tsconfig.json` maps a short `@/features/<name>` for each feature under it, which the build
  rewrites from its own table; lint judges both spellings
- **Static imports only under `src/`.** The rules above read `import … from` and `export … from`,
  so the forms they cannot read are refused outright: a dynamic `import()`, an `import("…")` type
  (write `import type { X } from "…"`), anything from node's `module` package
  (`createRequire`), `process.getBuiltinModule`, `module.require`, `eval`, and the `Function`
  constructor by every route lint can name: the identifier anywhere it is a value, a
  `constructor` read (an async function's is one), `Reflect.construct`, and a computed member of
  `globalThis` or `global` (ADR-0074, ADR-0078, #320 Y40). `process`, `module`, `globalThis` and
  `global` are read only as `x.y`, never assigned, destructured or passed, so no alias reaches
  them (`architecture-boundaries` D-06). `require` is called by name or not at all: an alias
  or `require` passed as a value is refused (#375 Z41). These rules read names: a property name built at run
  time (`x["con" + "structor"]`) cannot be read by a lint rule, so they are a tripwire, not a
  proof, and review is the rest. A file that truly needs a lazy import gets a named exemption in
  `eslint.config.mjs`
- **Infrastructure layer** implements domain interfaces and wires to frameworks. `persistence/`
  imports nothing from `http/`: what both need sits beside them in `infrastructure/`, as a list's
  cursor does (ADR-0139). A handler reads its input through `pickValidated`, never `req.params`,
  `req.query` or `req.body`, and holds no rule about a resource: a query or use case throws the
  `NotFoundError` (#424 K43). A token for
  an emailed link is minted and hashed through the `TokenHasher` port (`LinkTokenCrypto`), as a
  refresh token is (`RefreshTokenCrypto`); `architecture.test.ts` fails on `createHash` or
  `randomBytes` in an `application/` (#375 Z43)
- **feature.ts** is the composition root — instantiates repos, providers, use cases

## Banned Imports (ESLint-enforced)

Never import from these legacy paths — they no longer exist:

- `src/services/**`, `@services/**`
- `src/controllers/**`, `@controllers/**`
- `src/routes/**`, `@routes/**`

## Domain Entity Pattern

```typescript
class MyEntity {
  private constructor(private props: MyEntityProps) {}
  static fromPersistence(raw: PersistenceData): MyEntity { ... }
  get id(): string { return this.props.id; }
  changeSomething(value: string): void { this.props.field = value; this.touch(); }
  private touch(): void { this.props.updatedAt = new Date(); }
}
```

## Manual Dependency Injection

Each feature exports a factory function — no DI container:

```typescript
export function buildAuthFeature() {
  const repo = new UserRepositorySequelize();
  const hasher = new BcryptPasswordHasher();
  const tokenProvider = new JwtTokenProvider();
  const registerUser = new RegisterUser(repo, hasher, tokenProvider);
  return { registerUser /* ... */ };
}
```

A feature's queue handlers are built by the same factory, from the same dependencies as its use
cases (`dummyLogsHandler` in `buildMetricLogFeature`), so no process can wire them differently.

### One wiring for every entry point (ADR-0056)

The application runs as two processes, `src/server.ts` and `src/worker.ts`. When a feature needs
an adapter that another feature provides, it is wired once in `src/composition/`
(`buildWiredMetricLogFeature`), and both entry points call that function. The same holds for a
feature only the server uses: a `feature.ts` imports no other feature. What composition must supply
is the factory's first parameter, `deps` (`{ metricAccess }`; metric's is `{ settings }`,
metric-category's `{ metricCache }`), ahead
of the optional overrides (`metric-access-wiring` D-01, D-03); `architecture.test.ts` fails on a
`feature.ts` that imports another feature.

- An entry point never calls such a feature's `buildXFeature` itself, and `src/worker.ts` imports
  nothing from a feature's `domain/`, `application/` or `infrastructure/`.
- `src/composition/` imports a feature through its `feature.ts` or `public.ts`, never `index.ts`:
  `index.ts` exports the router, which loads express and every rate limiter into the worker.
- A factory's no-op defaults (`NoopVisualizationInvalidation`) are for tests. They are not
  referenced anywhere else in `src/`.

`__tests__/unit/architecture.test.ts` › "entry points share one wiring" enforces all three. The
worker once built its handler by hand with the no-op, and queued jobs left charts stale (audit R5).

A feature writes another feature's table only through that feature's adapter, wired the same way
(ADR-0115): metric creates a new metric's settings row through metric-settings'
`DefaultMetricSettingsSequelize`. Every model is reachable as `models.<Name>` with no import, so
`architecture.test.ts` reads those uses: a write to another feature's model fails, and the files
that read one (a join, a count) are a frozen list, changed on purpose in the pull request that
adds one. Raw SQL is read the same way, with a list of its own (#426 Y45): write a table's name out in
the SQL, never from a variable, which the test cannot read and refuses.

## Export Convention

Three surfaces per feature (ADR-0045, ADR-0078):

- **`index.ts` is for `src/app.ts` only.** It exports the router factories (`createXRouter`), and
  re-exports what of `public.ts` the app needs: all of it in most features, three names in auth,
  which adds the organization, invite and membership routers. `buildXFeature` is reached through
  `feature.ts`. `createApp` calls the
  factories at mount time. `feature.ts` may also be
  imported by `src/composition/` (ADR-0056).
- **`public.ts` is what other features' infrastructure and `src/composition/` import** — a
  deliberately narrow set (mappers, DTO helpers, `authMiddleware`, adapters). Another feature's
  domain and application may not import it.
- **`contract.ts` is what other features' domain and application import** (ADR-0078). It
  re-exports domain types from its own feature's `domain/` and nothing else; lint holds it to the
  domain's rules. Only metric-category has one (`type MetricCategory`).
- **Nothing else of another feature is importable.** ESLint rejects a feature importing another
  feature's `index.ts`, bare alias or `feature.ts`, and anything under its `domain/`,
  `application/` or `infrastructure/`. Both spellings are checked: the short alias (`@/features/metric/...`) and the
  full path (`@/features/public/metric/...`). `__tests__/unit/feature-boundaries.lint.test.ts`
  proves each rule rejects, `feature-boundaries.by-rule.lint.test.ts` proves it by name in every
  kind of file (ADR-0139), and `architecture.test.ts` catches a relative import that crosses into
  another feature.
- **A port belongs to the feature that consumes it** (ADR-0023), so a contract carries no port.
  If a feature needs something from another, it declares the interface in its own
  `application/ports/` and receives the adapter, which the provider exports from its `public.ts`. `MetricAccessPort` is the worked example: one
  copy each in metric-log, metric-settings and analytics, all satisfied by `MetricAccessSequelize`,
  which `src/composition/` passes in. Metric keeps a fourth, the one its adapter implements. `MetricTrendPort` is the same in reverse: metric declares it,
  and `src/app.ts` hands it analytics' query. No two features import each other both ways;
  `architecture.test.ts` fails on a pair
- **Importing a feature module constructs nothing.** No router, feature or middleware is built at
  module scope. `__tests__/unit/architecture.test.ts` enforces this.
- **A feature is handed to its router** (ADR-0072). `src/composition/features.ts`
  (`buildWiredFeatures`) builds every feature once; `src/app.ts` (`createApp`) hands each to its
  router, `createXRouter(feature)`, which builds `createXController(feature)`. A controller keeps
  no module-level slot and builds nothing, and no file exports an `install*Feature` or `*ForTest`
  hook; `architecture.test.ts` fails on each. A test that needs a different feature builds an app
  of its own with `appWith({ ... })` (`__tests__/integration/helpers/app-with.ts`) or calls the
  controller factory with a stub. One slot is left on purpose: `authMiddleware`'s default
  instance, which routers and tests refer to by identity
- Use `.js` extensions in all import paths (ESM)

## Post-response work

Work a handler starts but does not await — the verification email, the cache write — goes through
`runInBackground(label, task, meta)` from `src/utils/background-tasks.ts`, never a bare
`promise.catch(...)` (ADR-0054). A bare promise cannot be waited for: shutdown closes the database
underneath it, and the next integration test truncates the tables it is writing to. Shutdown and
the integration setup both call `drainBackgroundTasks()`.

Lint enforces it (ADR-0076): `no-floating-promises` and `no-misused-promises` are errors in every
linted file. A promise is awaited, handed to `runInBackground`, given a `.catch` that handles the
failure, or marked `void` with a comment saying why nothing awaits it. Shutdown itself goes through
`createShutdown` (`src/utils/shutdown.ts`): it runs once, within one deadline, and ends by sending
the logs and what Sentry holds, so an entry point passes no `flush` of its own (ADR-0103). It is told how
the process stops: `clean`, `failed` or `crashed`. Only `crashed`, an error nothing caught, skips the wait
for work in progress; a required Redis gone for good is `failed` (ADR-0076).

A handler that awaits work which sends an email runs it through `runInRequest(label, task)`, in the
same file (ADR-0134). Shutdown cuts a connection still open at its bound while the handler runs on;
the drain waits for what is registered here, and nothing else. The invite and the email change do.

- The label names the work in logs and in the drain-timeout warning; keep it stable.
- `meta` is logged on failure. Ids only — never an email address or a token.
- A failure is also reported to Sentry, tagged with the label alone, so the label is a fixed name, never
  input. The task lets its failure out: one that catches it loses the report (#425).
- The work is not durable: a crash loses it. Anything that must not be lost belongs on the queue.
- The verification email is on the queue (ADR-0067): `ScheduleEmailVerification` publishes a job
  the worker sends, and falls back to `runInBackground` only when the queue is off or a publish
  fails. A new job follows it: the message carries ids, never an address or a token; the handler
  reads its body with `readJobBody` and checks every field before acting, so a bad one parks
  (`src/shared/application/messaging/job-body.ts`); it does its writes inside
  `MessageIdempotencyPort.runOnce`, which records it per queue, and an email job sends after that
  commits (below); and its queue is declared through
  `assertWorkQueue` in `topology.ts`, its retries waiting in a queue per delay (ADR-0073). Inside
  `runOnce`, every repository call passes the `tx` the work receives, so a job holds one connection;
  a read through the pool there deadlocks once the pool is full of jobs (ADR-0077). Its consumer
  in `src/worker.ts` takes the worker's one `JobSlots`, sized from `DB_POOL_MAX`, so the worker
  runs no more job transactions at once than its pool holds (ADR-0100), and a job frees its slot
  when its transaction settles: an email handler passes its whole `MessageContext` to
  `runQueuedSend`, whose `afterTransaction` frees it before the send (ADR-0119);
  `ConsumerOptions.slots` is required, and
  `architecture.test.ts` fails on a consumer that gets a set of its own. It also says `bulk: true` or
  `bulk: false`, or that test fails: a job is bulk when one person can queue many at once, or when one runs
  for seconds, such as an import. Bulk jobs leave two slots free, so an email never waits for one to
  finish (ADR-0153). The password-reset email does the same,
  with its fallback in the request (ADR-0069), and so does the invite email (ADR-0070).
- **No process sends inside a transaction** (ADR-0105, ADR-0108; X62). A request or a job that
  waited on the provider inside a transaction held a pooled connection, and the rows it wrote, for
  the send: enough requests took the whole pool, and a job held up a password change for its user.
  A use case splits its job into `prepareInTransaction`, which writes through `tx` and returns the
  message, and `send`; the writes always commit first, so a link that arrives, however late, names a
  saved row (ADR-0134). `runOnceThenSend` (`src/shared/application/messaging/`) commits the writes
  and the job's record as pending, sends holding no connection, then marks the record complete;
  a failed send releases it. A worker's email handler calls `runQueuedSend`, which throws the
  retryable `SendInFlightError` for a copy that meets a send in flight, so the consumer retries it,
  uncounted, instead of acking it; a copy that finds the record pending past
  `EMAIL_JOB_STALE_AFTER_MS` takes the job over, its sender taken for dead.
- A failed publish may still have reached the broker, so a fallback after one is the job itself:
  `runUnpublishedSend` (`src/shared/application/messaging/`) under the `messageId` it tried to
  publish and the job's queue (`QUEUES` in `job-routes.ts`), so whichever of it and the worker runs
  second sends nothing; a copy the worker takes during the fallback's send is retried, and is sent
  if that send fails (ADR-0108). The email's own use case calls it, never `feature.ts`, which only
  wires; one that sends after the response is handed `runInBackground` (`RunInBackground` port).
  Only the jobs listed in `architecture.test.ts` call `runOnce`
  themselves, every worker email handler calls `runQueuedSend`, and only `runOnceThenSend` calls
  `complete` and `release`. An unroutable
  publish rejects, and a channel the broker refuses makes the publisher report itself off, so the
  caller takes its queue-off path instead of the process stopping (ADR-0080). A channel the broker
  closes, or whose consumer it cancels, is reopened with backoff through `ReopeningChannel`, which
  every publisher and consumer channel is built on (ADR-0102). A failed job's retry goes out on the
  channel the job came in on, so a consumer takes no publisher (ADR-0127). A new job's fallback
  follows the same rule.

No cache call runs inside a database transaction or a job's slot: a use case clears after its
transaction commits, and a queue handler calls `afterTransaction` before it clears (ADR-0123).
