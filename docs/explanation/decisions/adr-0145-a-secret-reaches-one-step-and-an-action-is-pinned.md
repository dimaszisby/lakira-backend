# ADR-0145 — A secret reaches the step that uses it, and an action is pinned by commit

- **Status:** Accepted
- **Date:** 2026-12-26
- **Related:** issue #507. Extends what [ADR-0135](./adr-0135-staging-is-checked-every-day.md) did for the daily staging
  check to every workflow. The install action is [ADR-0094](./adr-0094-ci-runs-unit-tests-on-workers-from-a-cached-install.md)'s
- **Origin:** finding `SEC-20261226-006` of the security audit of 2026-12-26 (Medium). The owner chose Dependabot with
  plain test values that day, and approved the rest with the plan

> **Status note (2026-12-27).** Decision 4 says that Dependabot updates GitHub Actions only. It also updates the production
> image's Node release now ([ADR-0147](./adr-0147-the-production-image-is-pinned-and-holds-no-package-manager.md), #510).

---

## Context

The two deploy jobs set their secrets for the whole job, so the package install and the build could read staging's
database address. They also held a `JWT_SECRET` and a health address that nothing in them read.

The actions were pinned by tag, in 24 places. A tag such as `v4` is moved with each release, and whoever controls the
action's repository can move it to anything. The contract job pinned four Python packages and let 48 others float.

So one bad release of a package or of an action could have read staging's secrets.

## Decision

1. **A secret is set on the step that uses it,** never on a job or a workflow. `ci-workflow-shape.test.ts` holds the whole
   list of steps and their secrets, so a new one is added there or fails.
2. **The test jobs hold no secret.** Their database password and `JWT_SECRET` are plain values in the workflow. They
   protect a database that lives as long as the job, on a machine nobody else reaches.
3. **An action is pinned by its full commit, with its version in a comment,** in the workflows and in this repository's own
   actions. An action of this repository is used by path.
4. **Dependabot proposes newer versions,** for GitHub Actions only: once a month, in one pull request, for releases at
   least seven days old. The owner merges it as any other.
5. **The contract job's Python packages are all pinned with hashes.** `requirements.in` names the four that matter, and
   `requirements.txt` is generated from it.

## Options considered

- **Keep the test secrets, with a copy for Dependabot:** a run that Dependabot starts reads only Dependabot's own secrets.
  Every fork would need both copies before its CI passed, to protect nothing.
- **Update the pins by hand at the quarterly audit:** no bot, but a fix to an action could wait three months.
- **Call the deploy hook from a job of its own,** with no packages installed: it would keep the hook's address from them.
  The migration needs the packages and the database address together, and that address is worth more.
- **Upgrade the actions in the same change:** a failure would not say whether the pin or the new version caused it.

## Consequences

- A step that needs a secret and does not have it fails. In a deploy, that is the migration, before anything is released.
- This narrows what can read a secret and does not end it. The migration runs installed packages with the database
  address, and the steps of a job share a machine.
- A fork's CI passes without a secret, and so does a pull request from a fork.
- `STAGING_HEALTH_URL`, `PRODUCTION_HEALTH_URL`, `JWT_SECRET_PRODUCTION`, `JWT_SECRET_TEST` and `POSTGRES_PASSWORD_TEST`
  are read by nothing.
- Dependabot reads its settings from the default branch, `dev`.
