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
node --env-file=tmp/security/audit/api.env dist/server.js
```

The seed makes a new database each time, with two organizations and an owner, an admin and a member in each.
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

### LC-SESSION-01: the token's secret cannot be guessed

1. The `secret` probe tries every value this repository has published for `JWT_SECRET`. Locally it proves only
   that the check works.
2. The deployed secret is what matters, and only the owner can test it. They sign in to the deployment, save
   the access token to a file outside the repository, and run this. It sends nothing, and never prints a secret.

   ```bash
   npm run security:audit:probe -- secret --token-file ~/token.txt --wordlist ~/words.txt
   ```

3. Record the result, never the token. Delete the file.

### LC-INPUT-03: input cannot change the server's objects

1. Run `prototype`, on an API you started for it: once a prototype has changed, every later result is wrong.
2. Search `src/` for code that copies keys it did not choose: `Object.assign`, a loop over `Object.keys` that
   assigns, or a merge from a package.

### LC-ABUSE-01: a client cannot leave its limit

1. Run `address`. It sends what a client behind one proxy can send.
2. Compare `TRUST_PROXY` in each deployment with the number of proxies in front of it. One too many lets a
   client choose its own address.

### LC-ABUSE-03: links, rotations and counters used at the same time

The integration tests hold the database at the moment that matters, which a probe can only hope to hit. For
each row, also remove the lock or the condition in a copy, and check that the test fails.

| Used at the same time       | Test file                              | Test                                                                       |
| --------------------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| One password reset link     | `auth-password-reset.test.ts`          | sets one password when two resets race with the same token                 |
| One verification link       | `auth-verify.test.ts`                  | spends the link once when two verifications race with it                   |
| One email change link       | `auth-credential-changes.test.ts`      | two confirmations racing each other change the email once                  |
| One invite link             | `organization-membership.test.ts`      | creates one membership when two accepts race with one invite               |
| Two invites for one address | `organization-membership.test.ts`      | AC-1: two concurrent invites leave one invite                              |
| One refresh cookie          | `auth-session-family-ordering.test.ts` | a spent cookie ends the token a rotation was issuing when it was presented |
| A refresh and a logout      | `auth-session-family-ordering.test.ts` | a logout ends the token a rotation was issuing when it arrived             |
| Sign-in guesses             | `auth-lockout.test.ts`                 | judges at most 5 of 30 parallel wrong guesses                              |
| Current password guesses    | `auth-credential-changes.test.ts`      | parallel guesses cannot outrun the limit: at most 5 are judged             |

### LC-DATA-03: no live secret in the git history

A clone leaves out the branches of closed pull requests, which anyone can still read on GitHub. Fetch them
first.

```bash
git fetch origin '+refs/pull/*/head:refs/remotes/pull/*'
gitleaks git --redact --no-banner --log-opts=--all --report-format json --report-path tmp/security/gitleaks.json .
```

For each result, find out whether the value was ever real. A live secret is replaced first, by the owner.
Removing it from the history is not a fix: assume it was read.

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

### LC-CICD-03: what the workflows run

```bash
uvx zizmor@1.33.1 --offline .github
```

Then read each workflow for what a linter cannot judge: which jobs hold a secret, whether a pull request from a
fork can start one, and whether an action from outside GitHub is worth its access. An action pinned by a tag
runs whatever its owner points the tag at next.

### LC-RUNTIME-03: what is in the image

```bash
docker build -t audit-image . && docker save audit-image -o tmp/security/image.tar
docker run --rm --cap-drop ALL -v "$PWD/tmp/security:/scan:ro" aquasec/trivy:0.76.2 image --input /scan/image.tar --scanners vuln --ignore-unfixed --no-progress --format json > tmp/security/trivy.json
docker image inspect audit-image --format '{{.Id}}'
```

Record the image's id with the result. Check that the base image is still supported, and that the image runs as
a user of its own.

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
