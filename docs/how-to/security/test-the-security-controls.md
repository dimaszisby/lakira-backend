# Test the security controls

How to test a control of the
[master checklist](../../reference/security/security-audit-master-checklist.md) that a table lookup does not
settle: what to run, what passes, and what does not count as an answer. An audit run follows this page
([Run a security audit](./run-a-security-audit.md)), and it works for one control on its own too.

The audit tests a stack on your own machine. The seed and the probes refuse any other address, so none of
this can reach staging or production.

## Start a local stack

Use a fresh clone. The API and its scripts read `.env` files from the folder they start in, and yours may
name a real service.

```bash
git clone <repository> audit && cd audit && npm ci && npm run build
cp .env.test.example .env.test
docker run -d --name audit-pg --tmpfs /var/lib/postgresql/data -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=audit postgres:16-alpine
docker run -d --name audit-redis --tmpfs /data -p 127.0.0.1:56379:6379 redis:7-alpine
export DB_PORT=55432 DB_USER=postgres DB_PASSWORD=audit REDIS_PORT=56379
npm run security:audit:seed
node --env-file=tmp/security/audit/api.env --import ./dist/instrument.js dist/server.js
```

The seed makes a new database each time, with two organizations and an owner, an admin and a member in each,
and an invite from each of them.
It writes their password, the token secret and the API's settings to `tmp/security/audit/`, which git ignores.

In another terminal:

```bash
npm run security:audit:probe
```

| Probe         | Control                      | Passes when                                                                                                    |
| ------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `address`     | `LC-ABUSE-01`                | A client cannot leave its limit by inventing an address or moving within its IPv6 /64                          |
| `enumeration` | `LC-AUTH-03`                 | A known and an unknown address get the same answer, in the same time                                           |
| `secret`      | `LC-SESSION-01`              | The token's secret is none that this repository has published                                                  |
| `roles`       | `LC-AUTHZ-01`, `LC-AUTHZ-02` | Each role may do what it should and no more, and nobody can give themselves a role                             |
| `tenants`     | `LC-AUTHZ-01`                | Another member's id gets the answer of an id that does not exist, shows none of their data, and changes no row |
| `prototype`   | `LC-INPUT-03`                | No query or body changes a later answer                                                                        |

All six take about 20 seconds. Name one or more to run only those: `npm run security:audit:probe -- roles`.
A run uses the seed up, so seed and start the API again before the next. The results are also in
`tmp/security/audit/probes.json`: copy what you cite into the run, without the ids.

When you are done: `docker rm -f -v audit-pg audit-redis`.

## Steps by control

### LC-ARCH-01: every entry point is in the threat model

1. List the operations of the OpenAPI file, and the queues `src/worker.ts` consumes.
2. Passes when each is covered by an entry point and a trust boundary in the run's `threat-model.md`.

### LC-ARCH-02: the threats to what matters are written down

1. Compare the assets with the last run's, and add what the API gained since.
2. Passes when each asset has a scenario, and each scenario names its controls and a rating.

### LC-AUTH-01: sign-up and sign-in input is validated

1. Read `src/features/shared/auth/infrastructure/http/router.ts`. Each route with a body has
   `requireJsonObjectBody` and `validate` ahead of its controller.
2. Run `auth-credential-limits.test.ts` and `json-body-guard.test.ts`.
3. Compare each address and name rule with the database model's own. Passes when the model refuses nothing the
   schema accepts: what it refuses alone is answered 500.

### LC-AUTH-02: sign-in guesses are bounded

1. Read the router and `LoginUser.ts`: the limiter is first, and the attempt is counted before the account is
   looked up.
2. Run `auth-lockout.test.ts` with `ENABLE_REDIS_INTEGRATION=true`. Without it the file is skipped, which is
   not a pass.
   It also proves that a completed reset ends the lockout (ADR-0148).
3. Run the `address` probe. CI turns the limiters off, so its tests do not prove them.
4. Run `rate-limiter.test.ts`: the window of the reset limit is no longer than a reset link's life, so an address
   that is refused a reset still has a working link.

### LC-AUTH-03: whether an answer reveals an account

1. Run the `enumeration` probe on a machine that is otherwise idle: it compares times.
2. List the routes that take an address and need no sign-in. The probe asks the sign-in and forgot-password
   routes. A new one belongs in `scripts/security/probes/enumeration.ts`.
3. Read `SECURITY.md` for the accepted cases, and check that no other route answers as they do.

### LC-AUTH-04: a password or an email changes safely

Run the tests below, then read each use case for a path they miss.

| Must hold                                                | Test file                                    | Test                                                                                  |
| -------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------- |
| A change needs the current password                      | `auth-credential-changes.test.ts`            | a wrong current password answers 400 on the field, never 401, and changes nothing     |
| Guesses at it are bounded                                | `auth-credential-changes.test.ts`            | parallel guesses cannot outrun the limit: at most 5 are judged                        |
| One session's guesses leave another's count alone        | `auth-credential-changes.test.ts`            | counts per session: another session still ends it, and changes the password           |
| A changed password ends the other sessions               | `auth-session-revocation.test.ts`            | revokes every earlier refresh cookie and sends this session a new one                 |
| A reset password ends every session                      | `auth-session-revocation.test.ts`            | revokes every refresh cookie, and the new password logs in                            |
| A sign-in that was under way does not outlive the change | `auth-session-password-version.test.ts`      | refuses a login that verified the old password while a change committed               |
| A change ends the reset links                            | `auth-credential-changes.test.ts`            | a reset link from before the change no longer sets a password                         |
| A reset ends the other reset links                       | `auth-password-reset.test.ts`                | voids every other live reset link of the user                                         |
| An email changes only once the new address confirms it   | `auth-credential-changes.test.ts`            | with the current password: 202, the account keeps its address, and both emails go out |
| A changed email ends the links sent before it            | `auth-credential-changes.test.ts`            | revokes the verification and reset links sent before it                               |
| A password change cancels a pending email change         | `auth-email-change-password-version.test.ts` | cannot be confirmed once a password change that was already running commits           |

### LC-AUTHZ-01: one member cannot reach another's data

1. Run `tenants` and `roles`. `tenants` reads the routes from the OpenAPI file, so a new route is covered as
   soon as it is documented there. It stops, and says so, at an id whose owner the seed does not have.
2. Compare the routes in the code with the ones in the OpenAPI file. A route missing there is not probed.
3. Read the routes that return a list or a sum, and check that the owner is in the query itself, not filtered
   after. The probe cannot see whose rows a sum counted.

### LC-AUTHZ-02: no one can give themselves a role

1. Run the `roles` probe, and `organization-roles.test.ts`.
2. Read each write schema. Passes when none takes an owner, an organization or a role that its route then acts on
   without a check.

### LC-SESSION-01: the token's secret cannot be guessed

1. The `secret` probe tries every value this repository has published for `JWT_SECRET`. Locally it proves only
   that the check works.
2. The deployed secret is what matters, and only the owner can test it. They sign in to the deployment, save
   the access token to a file outside the repository, and run this. It sends nothing, and never prints a secret.

   ```bash
   npm run security:audit:probe -- secret --token-file ~/token.txt --wordlist ~/words.txt
   ```

3. Record the result, never the token. Delete the file.

### LC-INPUT-01: input is validated before use

1. Read each router. Each route with a body, a query or an id has `validate`.
2. Run `json-body-guard.test.ts` and `requests-match-the-spec.test.ts`.
3. Read a record by its id in capitals, change it, and read it again. Passes when both answers are current.

### LC-INPUT-02: a body has a size limit

1. Run `__tests__/integration/middleware/error-envelope-residuals.test.ts`: an oversized body gets 413.
2. Run `__tests__/unit/shared/middleware/http-pipeline.test.ts`: a request is counted before its body is read.
3. Run `__tests__/unit/openapi-request-rules.test.ts`: every text field of a request body states a longest size.
4. Read `REQUEST_BODY_LIMIT` in `src/config/zodEnv.ts`, and in each environment.

### LC-INPUT-03: input cannot change the server's objects

1. Run `prototype`, on an API you started for it: once a prototype has changed, every later result is wrong.
2. Search `src/` for code that copies keys it did not choose: `Object.assign`, a loop over `Object.keys` that
   assigns, or a merge from a package.

### LC-API-01: the docs need a sign-in

1. Ask for `/api/v1/docs/` and `/api/v1/docs/openapi.json` without a token. Passes when both answer 401.
2. Run `__tests__/integration/docs/swagger.test.ts`.
3. Run `__tests__/unit/config/zodEnv.production-guard.test.ts`: `SWAGGER_REQUIRE_AUTH=false` is refused.

### LC-API-02: CORS matches the routes

1. Run `__tests__/unit/scripts/cors-methods-rule.test.ts` and `__tests__/integration/middleware/cors.test.ts`.
2. Send an `Origin` that is not listed. Passes when no `Access-Control-Allow-Origin` comes back.

### LC-API-03: a method a path does not have is refused

1. For each path of the OpenAPI file, send one method it does not list.
2. Passes when each answers 405 with `Allow`. `/health`, `/ready` and `/admin/_ping` answer 404, which is known.
3. Run `__tests__/unit/shared/middleware/method-guard.test.ts` for TRACE.

### LC-DATA-01: the database's certificate is checked

1. Run `__tests__/unit/config/config-cjs-tls.test.ts` and `__tests__/unit/config/db-tls-warning.test.ts`.
2. `grep -rn "rejectUnauthorized" src`. Passes when only `db.ts` and `config.cjs` set it, from the setting.

### LC-DATA-02: a missing secret stops the start

1. Run `__tests__/unit/config/zodEnv.connection-url.test.ts` and `zodEnv.production-guard.test.ts` beside it.
2. Start the built server without `JWT_SECRET`. Passes when it exits with 1 and names the variable, not a value.

### LC-DATA-03: no live secret in the git history

A clone leaves out the branches of closed pull requests, which anyone can still read on GitHub. Fetch them
first. With them the scan takes about 15 minutes, so run it apart from the test suites, which it slows down.

```bash
git fetch origin '+refs/pull/*/head:refs/remotes/pull/*'
gitleaks git --redact --no-banner --log-opts=--all --report-format json --report-path tmp/security/gitleaks.json .
```

For each result, find out whether the value was ever real. A live secret is replaced first, by the owner.
Removing it from the history is not a fix: assume it was read.

### LC-LOG-01: no secret or address in a log

1. Run the unit tests `logger-redact`, `logger-error-payload`, `sentry-scrub` and `error-log-lines`.
2. Keep the API's output while the probes run. Search it for the seed's addresses and password, for `eyJ`, and
   for the addresses the probes send from. Passes when none is there.

### LC-LOG-02: an error shows nothing of the inside

1. Run `__tests__/unit/shared/middleware/error.test.ts` and `not-found.test.ts` beside it.
2. Passes when a 5xx outside development and test holds the fixed message, with no stack and no SQL.

### LC-ABUSE-01: a client cannot leave its limit

1. Run `address`. It sends what a client behind one proxy can send.
2. Compare `TRUST_PROXY` in each deployment with the number of proxies in front of it. One too many lets a
   client choose its own address.

### LC-ABUSE-02: test-only routes are off

1. `grep -rn "ENABLE_DUMMY_ENDPOINTS" src`. Each dummy route is behind the flag and behind the sign-in.
2. Run `__tests__/unit/features/metric/infrastructure/http/router.test.ts`, and the one of `metric-log`.
3. Load the settings with `NODE_ENV=production` and the flag on. Passes when that is refused.

### LC-ABUSE-03: links, rotations and counters used at the same time

The integration tests hold the database at the moment that matters, which a probe can only hope to hit. For
each row, also remove the lock or the condition in a copy, and check that the test fails.

| Used at the same time       | Test file                                      | Test                                                                       |
| --------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------- |
| One password reset link     | `auth-password-reset.test.ts`                  | sets one password when two resets race with the same token                 |
| One verification link       | `auth-verify.test.ts`                          | spends the link once when two verifications race with it                   |
| One email change link       | `auth-credential-changes.test.ts`              | two confirmations racing each other change the email once                  |
| One invite link             | `organization-membership.test.ts`              | creates one membership when two accepts race with one invite               |
| Two invites for one address | `organization-membership.test.ts`              | AC-1: two concurrent invites leave one invite                              |
| An accept and a removal     | `invite-sender-rights.test.ts`                 | refuses an accept that waited for it                                       |
| An invite and a removal     | `invite-sender-rights.test.ts`                 | refuses an invite that was saved just after it                             |
| An accept and a cancel      | `organization-invites-list-and-cancel.test.ts` | lets the accept through when it was first, and the cancel finds nothing    |
| One refresh cookie          | `auth-session-family-ordering.test.ts`         | a spent cookie ends the token a rotation was issuing when it was presented |
| A refresh and a logout      | `auth-session-family-ordering.test.ts`         | a logout ends the token a rotation was issuing when it arrived             |
| Sign-in guesses             | `auth-lockout.test.ts`                         | judges at most 5 of 30 parallel wrong guesses                              |
| Current password guesses    | `auth-credential-changes.test.ts`              | parallel guesses cannot outrun the limit: at most 5 are judged             |

What to remove, one at a time, in a copy:

- **The four links:** the condition that the link is unused, in the repository's `spend` or `spendVoidingOthers`.
- **Two invites:** the unique index, in the copy's migration and a new database.
- **An accept and a removal:** the call to `deletePendingSentBy` in `RemoveMembership`.
- **An invite and a removal:** the check of `senderMayStillInvite` in `AcceptInvite`.
- **An accept and a cancel:** the condition that nobody has accepted it, in the invite repository's `cancel`.
- **One refresh cookie:** the family lock in `findByTokenHashForUpdate`. The one in `revokeFamily` changes nothing
  here, since the look-up has already taken it.
- **A refresh and a logout:** the family lock in `revokeFamily`.
- **The two counters:** the call to `reserve` in `LoginUser` and in `ConfirmCurrentPassword`.

### LC-SCA-01: known flaws in production packages are looked at

1. `npm audit --omit=dev --json > tmp/security/npm-audit-production.json`
2. Check that the file has `metadata`. Without it the scan failed, and zero flaws means nothing.
3. Passes when no critical or high is open, and each other one has a line in `dependency-policy.md`.

### LC-SCA-02: the triage is written down

1. Compare the newest snapshot in `docs/reference/security/dependency-policy.md` with today's `npm audit`.
2. For each package it calls development only, check with `npm ls <package> --omit=dev` that it is.

### LC-SCA-03: no malicious package

`npm audit` lists known flaws. It says nothing about a package written to do harm. Scan a clean install, with no
network and no secret in reach.

```bash
npm ls --omit=dev --all --parseable | tail -n +2 | sort -u | sed "s|^$PWD|/scan|" > tmp/security/packages.txt
docker run --rm -i --cap-drop ALL --network none -v "$PWD/node_modules:/scan/node_modules:ro" --entrypoint sh ghcr.io/datadog/guarddog:v3.2.0 -c 'while read -r p; do guarddog npm scan "$p" --output-format json; echo; done' < tmp/security/packages.txt > tmp/security/guarddog.jsonl 2> /dev/null
```

- **Count the answers.** There is one line for each package. A line whose `errors` is not empty scanned nothing,
  and still says `"issues": 0`.
- Read what each result points at. A package that runs commands for a living is reported too.
- List the packages that run code when they are installed, and any that does not come from the npm registry:

  ```bash
  jq -r '.packages | to_entries[] | select(.value.hasInstallScript) | .key' package-lock.json
  jq -r '.packages[].resolved // empty' package-lock.json | grep -v '^https://registry.npmjs.org/'
  ```

### LC-CICD-01: the security job runs where it should

1. Read `backend-ci.yml`. The unit, integration and contract jobs need `security_delta`.
2. Run `__tests__/unit/ci-workflow-shape.test.ts`.
3. Open the last run on `dev` and on `staging`. Passes when `Security Delta Checks` succeeded and its artifact
   holds an audit with `metadata`.

### LC-CICD-02: the gate stops what it should

1. Run `npm run test:unit:security-framework`.
2. Run the gate with a registry that does not answer: `npm_config_registry=http://127.0.0.1:9 npm run security:delta:gate`.
3. Give the evaluator a report of `{}`. Passes when both fail.
4. Run the gate with `npm_config_offline=true`. Passes when it finds as much as without it.

### LC-CICD-03: what the workflows run

```bash
uvx zizmor@1.33.1 --offline .github
```

Then read each workflow for what a linter cannot judge: which jobs hold a secret, whether a pull request from a
fork can start one, and whether an action from outside GitHub is worth its access.

`ci-workflow-shape.test.ts` fails on a secret set outside the step that uses it, and on an action that is not pinned
by commit. Check that Dependabot's monthly pull request is not left open.

### LC-RUNTIME-01: production refuses unsafe settings

1. Run `__tests__/unit/config/zodEnv.production-guard.test.ts` and `zodEnv.node-env-defaults.test.ts` beside it.
2. List the switches of `src/config/zodEnv.ts`. Passes when each unsafe value is refused in production, or a
   comment says why it is not.

### LC-RUNTIME-02: the API copes without Redis

1. Run `rate-limit-redis-outage.test.ts` in `__tests__/integration/middleware/`, and `auth-silent-redis.test.ts`.
2. Start the API with `REDIS_REQUIRED=false`, stop its Redis, and send six wrong passwords. Passes when `/ready`
   stays 200 and the sixth gets 429.

### LC-RUNTIME-03: what is in the image

```bash
docker build -t audit-image . && docker save audit-image -o tmp/security/image.tar
docker run --rm --cap-drop ALL -v "$PWD/tmp/security:/scan:ro" aquasec/trivy:0.76.2 image --input /scan/image.tar --scanners vuln --ignore-unfixed --no-progress --format json > tmp/security/trivy.json
docker image inspect audit-image --format '{{.Id}}'
```

Record the image's id with the result. Check that the base image is still supported, and that the image runs as
a user of its own.

### LC-IR-01: incidents are recorded

1. Read `docs/internal/incidents/`. Passes when each incident since the last run has a cause and what changed.
2. Fill in `incidents.md` and `decisions.md`, or say `None`.

### LC-IR-02: one run follows the last

1. Read the index. Each run says whether it was carried out.
2. Passes when each finding the last completed run left open is in this run's findings log.

## Tools from outside

None of them is a dependency or part of CI. Before using one:

- Take an exact version that is at least a week old, and record it. A scanner's own releases have been
  [replaced by harmful ones](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23).
- Give it only the files it scans: no home folder, no Docker socket, no token in its environment.
- Show it something it must report first. A scanner that read nothing also reports nothing.

## The other controls

They have no steps here. Test each by the Verification Method column of the master checklist, and add its steps
to this page in the same pull request as the run.

## In a fork

`tenants` and `prototype` read your OpenAPI file. A new kind of resource needs a row in
`scripts/security/seed-audit.ts` and its place in `scripts/security/probes/operations.ts`; the probe names it.
