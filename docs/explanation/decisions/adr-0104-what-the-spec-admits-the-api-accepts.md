# ADR-0104 — What the spec admits the API accepts: an empty stats range counts nothing, and no made-up cursor is sent

- **Status:** Accepted
- **Date:** 2026-11-28
- **Related:**
  - issue #315 (finding Y22 of the dated run of 2026-11-14; #299);
  - amends decision 2 of
    [ADR-0079](./adr-0079-metric-log-stats-are-one-ranged-aggregate.md) (metric-log stats over a
    half-open range).
- **Origin:** the owner chose, on 2026-11-28:
  - in the plan for #315: the stats range answers zeros when it is empty, and the organization
    lists keep refusing a cursor they did not issue;
  - after its review: the contract hook drops a generated cursor rather than the gate excusing a
    400, and the over-broad `schemathesis.toml` block is settled in its own issue.

> **Status note (2026-11-29).** Decision 4's open item is settled in #364. Every
> `schemathesis.toml` block now names its operations with `include-name`, and only five excuse a
> 400: three for an unknown token, two for an unknown current password. None excuses a 5xx. Two
> of the seven auth POSTs that narrowing uncovered were spec defects, both fixed in the spec: the
> email pattern (now zod's own), and the refresh cookie (now 86 base64url characters).
> A by-name exception is taken here where decision 3 refused one for the cursor: the cursor can
> be dropped in the hook, while a token or a current password is a secret no generated request
> can hold. What an exception hides is a wrong 400 on those routes' other fields; the shared
> `emailSchema` and `openapi-request-patterns.test.ts` pin the email and cookie rules, and the
> hook matches the password confirmation so the excused 400 is the intended one.
>
> **Status note (2026-12-28).** No route excuses a 400 any more (#248). The contract seed prepares
> people who hold a real password, session and link of every kind, and the hook gives each request
> on those routes one of them. The blocks the note above describes are kept for the run against
> staging, which has no such data, in `tests/contract/schemathesis/staging.toml`.
>
> **Status note (2026-12-04).** The title now holds beyond the stats range and the organization
> lists. #371 applied the same rule to the profile, the metric-settings bodies, the display patch
> and both analytics routes, and wrote the order down as
> [ADR-0107](./adr-0107-the-spec-states-what-it-refuses.md): the API accepts it, or the spec
> states the refusal as a schema, or in the description with one named hook rewrite. The decisions
> below are unchanged.

---

## Context

`npm run contract:local:gate` failed every run on three "API rejected schema-compliant request"
results.

- **`GET /metric-logs/stats`.** The spec gave `startDate` and `endDate` as two independent
  date-times. The API refused `endDate <= startDate` with 400 (ADR-0079 decision 2). A spec
  cannot state a rule between two query parameters.
- **`GET /organizations` and `GET /organizations/{id}/members`.** The spec gave `after` as any
  string. The API refuses `""` and any value that does not decode to a cursor it issued, with 400
  "Invalid cursor". A pattern can state a cursor's shape, but not which values the API issued.

The review found that a `schemathesis.toml` block's `include-path` and `include-method` combine as
OR. The existing `/auth/reset-password` block has therefore excused 400 and 5xx on every POST, and
a block scoped the same way to the organization lists would have excused 400 on every GET.

## Decision

1. **An `endDate` at or before `startDate` is an empty range.** The range is half-open,
   `startDate <= loggedAt < endDate`, so such a pair counts nothing and answers 200 with zeros, as
   "no log in scope" already does.
   - The query (`MetricLogStatsRepoSequelize`) returns no rows for it, and its cache key holds
     both bounds, so it caches zeros under a key of its own.
   - A datetime with no offset, or no datetime at all, is still 400.
2. **The organization lists still refuse a cursor they did not issue,** with 400. A silent
   restart from page one would let a client with a corrupted cursor read the same rows again.
   - The spec states what it can: `after` is non-empty base64url (`^[A-Za-z0-9_-]+$`), the
     previous page's `nextCursor`, and a value the API did not issue is answered 400.
3. **The contract hook sends no made-up cursor.** `tests/contract/hooks/seeded_ids.py` drops a
   generated `after` from positive cases on both lists. The gate excuses no status on them, so it
   stays strict on `limit` and the path `id`. The integration suite covers the bad-cursor 400.
4. **A new `schemathesis.toml` block names its operations with `include-name`**
   (`"METHOD /path"`), which matches exactly. The reset-password block keeps its scope until its
   own issue settles the seven auth POSTs that narrowing it uncovers.

## Options considered

- **A lenient cursor that restarts from page one**, as the metric lists do. Rejected by the owner:
  a corrupted cursor would re-read page one with no error.
- **Keep the stats 400 and excuse it in the gate.** Rejected by the owner: the gate could then not
  catch a wrong 400 on that operation.
- **Excuse 400 on the two lists in `schemathesis.toml`,** scoped by exact name. Rejected by the
  owner after review: it excuses every 400 there, a wrong one on `limit` included.
- **An `x-` extension describing the cursor.** Rejected: the generator does not read it.

## Consequences

- **A reversed or equal stats range now answers zeros instead of 400.** A client that showed that
  400 as a validation message no longer gets it.
- **The contract run no longer fuzzes `after` on the organization lists.** Their bad-cursor
  handling is proven by `organization-membership.test.ts`.
- **`contract:local:gate` passes on the gate profile.** Until the reset-password block is narrowed,
  it still excuses 400 and 5xx on every POST.

## Enforcement

- `__tests__/integration/api/metric-log-stats.test.ts`:
  - a reversed and an equal range count nothing, with logs on both sides;
  - a datetime with no offset is still 400.
- `__tests__/integration/api/organization-membership.test.ts`: an empty cursor and a base64url
  value that decodes to none answer 400 "Invalid cursor" on both lists.
- `npm run contract:local:gate` exits 0.
  - With the hook as it was, it fails on the two lists.
  - With the old stats refine, it fails on the stats.

## Links

- `src/features/public/metric-log/infrastructure/http/schema.zod.ts` (`aggregatedStatsQuery`)
- `src/lib/openapi/openapi-schemas.ts` (`MetricLogStatsQuerySchema`, `MembershipPageQuerySchema`)
- `tests/contract/hooks/seeded_ids.py`, `schemathesis.toml`
- Audit: `docs/internal/audits/saas-readiness/audit-2026-11-14.md` § 2 and § 6 (Y22)
