# Roll back a remote migration

Use this only when a migration that reached staging or production must be undone **now**, and a
forward migration through CI would take too long. Nothing else migrates those databases by hand: CI
applies every migration (`migrate:staging:ci`, `migrate:production:ci`, ADR-0090), and the
hand-run scripts that read a local `.env.staging` or `.env.production` were removed in #319.

## Prefer a forward migration

A new migration that reverses the change goes through the same path as any other: a pull request,
the tests, then CI applies it on the next deploy. It leaves a record in `src/migrations/` and in
`SequelizeMeta` that a hand-run undo does not. Undo by hand only when the broken migration is
taking the environment down and that path is slower than the outage allows.

## Undo the last migration

Run these from a checkout of the commit the environment is running, in a directory with no
`.env.staging` or `.env.production`: `src/config/config.cjs` loads the file named after
`NODE_ENV` when one is there, and anything it sets that the shell does not (a
`DB_SSL_REJECT_UNAUTHORIZED=false`, say) would apply.

1. **Read the database URL into the shell, without echoing it or writing it to a file.** For
   staging it is the staging Postgres's **external** URL (the same value as the
   `STAGING_DATABASE_URL` secret); for production, `PRODUCTION_DATABASE_URL`. `config.cjs` refuses
   to start without it.

   ```bash
   read -rsp "STAGING_DATABASE_URL: " STAGING_DATABASE_URL && export STAGING_DATABASE_URL
   ```

   That is bash. In zsh, where `-p` means something else, give the prompt after a `?`:

   ```zsh
   read -rs "?STAGING_DATABASE_URL: " STAGING_DATABASE_URL && export STAGING_DATABASE_URL
   ```

2. **See what would be undone.** `db:migrate:undo` reverts the newest applied migration, which may
   not be the one you mean. Read that file's `down()` before running it: some drop columns or
   tables, and what they held does not come back. Production also needs the database's CA in
   `DB_SSL_CA` if it is private: production refuses an unverified certificate.

   ```bash
   NODE_ENV=staging npx sequelize-cli db:migrate:status --config src/config/config.cjs --migrations-path src/migrations
   ```

3. **Undo one migration.**

   ```bash
   NODE_ENV=staging npx sequelize-cli db:migrate:undo --config src/config/config.cjs --migrations-path src/migrations
   ```

4. **Drop the URL from the shell.**

   ```bash
   unset STAGING_DATABASE_URL
   ```

For production, replace `staging` with `production` and `STAGING_` with `PRODUCTION_` throughout.

## Afterwards

- **The migration file is still on the branch,** so the next deploy applies it again. Land the fix
  — a corrected migration or a revert — before the next push to that branch.
- **The running release may expect the schema you just undid.** If it does, deploy the release
  before the migration too: on Render, redeploy that commit from the service's dashboard.
- **Never run `db:migrate:undo:all` against a remote database.** It undoes every migration and
  drops every table.
- **Record what was undone, and why,** in the incident or the issue that tracks the fix.
