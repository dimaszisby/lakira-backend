# ADR-0051 — A fork is proven in CI, and its database identifiers are underscore slugs

- **Status:** Accepted
- **Date:** 2026-09-29
- **Related:** Closes the regression that reopened SaaS-readiness caveat C1
  (`docs/internal/audits/saas-readiness/audit-2026-09-29.md` § 4.1, § 5). Complements
  `scripts/bootstrap-fork.sh` and `docs/tutorials/fork-and-rebrand.md`.
- **Origin:** `D-01`..`D-03` in the fork-test-credentials kit —
  [`fork-test-credentials`](../../internal/initiatives/fork-test-credentials/decisions.md)

---

> **Status note (2026-10-04).** Two additions, from audit findings S2 to S4 of 2026-10-03 (kit
> [`fork-openapi-gate`](../../internal/initiatives/fork-openapi-gate/decisions.md)). `Fork Smoke`
> now also runs lint, typecheck and `docs:openapi:check` on the bootstrapped tree: it used to prove
> a fork's tests and not its gates, and a fork's OpenAPI gate was failing unseen. And the generated
> spec's filename follows the package name, from `scripts/openapi-spec-path.js`, so bootstrap
> renames the file with the package. The bootstrap script also renames an existing `.env`, and a
> second run creates missing env files without rotating a secret that is in use.
>
> **Status note (2026-10-23).** The short name decision 1 slugs is now the name less a trailing
> `-backend` only, as `src/config/app-name.ts` derives it (ADR-0060); the script also stripped
> `-api`, so `acme-api` got `acme_*` databases beside an app named `acme-api` (register B-51, kit
> [`fork-bootstrap-leftovers`](../../internal/initiatives/fork-bootstrap-leftovers/decisions.md)
> D-07). Bootstrap also generates the broker login (D-06), renames only database identifiers in an
> existing env file (D-01), and finishes a rename an interrupted run left (D-04). `Fork Smoke`
> now fails when a template secret survives, when `.env` and `.env.test` disagree on a login, or
> when Compose publishes a port beyond `127.0.0.1` (D-08).
>
> **Status note (2026-10-25).** Bootstrap gives the Compose container, network and volume names the
> fork's database slug (`my_app_postgres_db`, `my_app_db_data_volume`): a fork on the template's
> machine took the template's database volume (register B-53, audit 2026-09-29 R12, kit
> [`fork-residue`](../../internal/initiatives/fork-residue/decisions.md) D-01). When it removes
> `docs/internal/` it turns each Markdown link into it into its text (D-02). `Fork Smoke` fails on
> a surviving template Compose name and on a link left pointing into `docs/internal/`.
>
> **Status note (2026-12-23).** `Fork Smoke` runs `npm test` on the same events as the main pipeline,
> and the owner keeps it (#376, the rest of B-85). It is not the same run: it tests the renamed copy,
> with its own database names and generated logins, and that is where a fork broke before (C1, R12,
> S2 to S4). It runs in parallel and is not a required check, so it holds up no merge. Running it only
> when the bootstrap script or the env templates change stays rejected, for the reason under Options
> considered.
>
> **Status note (2026-12-25).** `Fork Smoke` also runs `format:check` (#436 J20). Four Markdown files of a new fork failed it, since
> a rename shifts the columns of a table, and the tutorial told the reader to run Prettier on them. Bootstrap now pads the
> tables itself (`scripts/align-markdown-tables.js`), on its first run only.

## Context

`bootstrap-fork.sh` turns this template into a fork: it renames identifiers, writes `.env` and
`.env.test`, and prints the steps that end in `npm test`. On 2026-09-29 a fork dry-run showed those
steps failing on a fresh machine. The script renamed the database user in `.env.example`, from which
Compose creates the database role, but not in `.env.test.example` or in the SQL that creates the test
database. `.env.test` therefore logged in as `lakira_user`, a role the fork's database never has
(`password authentication failed for user "lakira_user"`).

The caveat had been marked closed a month earlier. It failed silently because nothing ever ran a
fork, and because the failure hides on any machine that runs the upstream stack: there, `lakira_user`
exists in the database on the same port, so a fork's tests pass against the wrong database.

The same fix exposed a second defect. The script's short name keeps hyphens, and the tutorial's own
example, `my-app`, would make the init SQL read `CREATE DATABASE my-app_test_db;`, which is invalid
unquoted.

## Decision

1. **Database identifiers use an underscore slug of the short name.** `DB_SLUG` is the short name
   with `-` replaced by `_`, and only the rule that writes `lakira_` identifiers uses it. `my-app`
   gives `my_app_user` and `my_app_test_db`; unhyphenated names are unchanged. Queue names and
   display names keep the short name as before.
2. **The test chain is renamed at bootstrap.** `.env.test.example` and
   `docker/db/init/01-create-dbs.sql` are rewritten with the rest, before `.env.test` is copied from
   its template, so `.env`, `.env.test` and the init SQL agree.
3. **A `Fork Smoke` workflow proves it on every push.** `.github/workflows/fork-smoke.yml` runs
   `bootstrap-fork.sh --name my-app` on the checkout, starts `db redis rabbitmq` from the fork's own
   Compose file, then runs `migrate:development`, `db:migrate:test` and `npm test`: the steps the
   script prints. It has the same triggers as `backend-ci.yml` and no path filter.
4. **A unit test pins the file agreement.** `__tests__/unit/bootstrap-fork.test.ts` runs the real
   script in a scratch copy and asserts that the three files agree, that the identifiers are valid
   unquoted, and that no `lakira_` survives in them. It failed on the previous script.

## Options considered

- **Derive the test credentials from `.env` at load time.** Rejected: it would change `loadEnv` for
  every developer, and couple the test database to the development one, to fix a bootstrap-time
  problem.
- **Quote the identifiers in the init SQL.** Rejected: every later hand-written query against a
  hyphenated database would need quoting too.
- **Service containers in the smoke job, as `backend-ci.yml` uses.** Rejected: their credentials are
  fixed in YAML, which skips exactly the chain under test (bootstrap → `.env` → Compose →
  `.env.test`).
- **Refuse hyphenated names.** Rejected: the tutorial recommends one (`my-app`).
- **A path filter on the script and the env templates.** Rejected: a fork's `npm test` can break
  from anywhere, such as a new test that needs a service, or a new required env key.
- **A job inside `backend-ci.yml`.** Rejected: its own workflow runs in parallel, and can be made a
  required check on its own.

## Consequences

- A hyphenated fork's database names differ from its package name (`my_app_*` for `my-app`).
- Roughly four to six minutes of CI per push. Making `Fork Smoke` a required check is a
  branch-protection setting, outside the repository.
- A new file that carries a `lakira_` identifier must be added to `FILES_SHORT`. The smoke job
  catches an omission anywhere in the test chain, and the unit test catches it in the three files
  it reads.
- Not addressed: the Compose file fixes its container and volume names, so on a machine that ran
  the upstream stack a fork reuses the upstream database. The tutorial says to verify on a clean
  machine or volume; changing the names is tracked separately (audit finding R12).

## Links

- `scripts/bootstrap-fork.sh`, `.github/workflows/fork-smoke.yml`,
  `__tests__/unit/bootstrap-fork.test.ts`
- `docs/tutorials/fork-and-rebrand.md` § 7
- `docs/internal/audits/saas-readiness/audit-2026-09-29.md` § 5
