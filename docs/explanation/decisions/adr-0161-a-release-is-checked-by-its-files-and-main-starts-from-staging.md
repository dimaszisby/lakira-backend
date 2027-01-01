# ADR-0161 — A release is checked by its files, and `main` starts again from `staging`

- **Status:** Accepted
- **Date:** 2027-01-01
- **Related:** issues #316 and #254. Amends the production gate of
  [ADR-0039](./adr-0039-release-identity-and-immutable-artifacts.md) Part 1. The staging deploy of
  [ADR-0090](./adr-0090-ci-is-the-only-path-that-deploys-staging.md) is unchanged
- **Origin:** finding Y64 of the dated run of 2026-11-14 (P2), and the owner's choices on 2027-01-01

> **Status note (2027-01-02).** Decision 2 is done. On 2027-01-01 the owner set `main` to staging's commit `9760886e` and turned
> the ruleset on again. The old commit, `2fc79449`, is the tag `archive/main-initial-commit`. "Up to date" was still on then, and
> went off on 2027-01-02, when it blocked the second release (#584).

---

## Context

The last step of `dev → staging → main` could not happen, for three reasons:

- **No shared history.** `main` was one commit from 2025 that held only a licence. GitHub opens no pull request between
  branches with no common commit.
- **A gate no release could pass.** The production job waited for staging to report `github.sha`, the commit pushed to
  `main`. Every merge makes a new commit, which staging never ran.
- **A rule only the first release could meet.** The ruleset of `main` asked for a branch that is up to date with `main`.
  Each release leaves a merge commit on `main` that `staging` doesn't have, so the second release would be blocked.

There is no production server yet ([ADR-0042](./adr-0042-vps-compose-deployment-topology.md)).

## Decision

1. **The gate compares files, then asks staging.** `scripts/staging-commit.sh` fetches staging's newest commit and fails
   unless `main` holds exactly the same files. The smoke suite then waits for staging to report that commit.
2. **`main` starts again from `staging`,** once, pushed by the owner over the old commit. The old commit stays as the tag
   `archive/main-initial-commit`.
3. **A release is a pull request from `staging` into `main`, merged with a merge commit.** Nothing is committed to `main`
   alone. Its branch need not be up to date with `main`.
4. **The production deploy is off until the repository variable `PRODUCTION_DEPLOY_ENABLED` is `true`.** A push to `main`
   runs the tests and deploys nothing. Before it is turned on, [`environments.md` § 6](../../reference/environments.md)
   lists what must be there.

## Options considered

**The gate**

- **Expect the commit that the release merged** (`HEAD^2`). It was built first. It names the wrong commit when `main` was
  set to staging's own commit, because that commit is a merge too.
- **Move `main` to staging's commit with no merge.** The ids would then match. GitHub's pull requests can't do it, so each
  release would be a direct push to `main`, past its rules.
- **Drop the release check.** A release could then ship code that staging never ran.

**The history**

- **Merge the two with `--allow-unrelated-histories`.** It keeps the old root for good, and with it a licence the project
  no longer uses.
- **Delete `main` and create it again.** It ends the same, and needs one more rule turned off.

**The deploy**

- **Let it fail until a server exists.** Every push to `main` would be red. The run would also create the `production`
  environment with no approval rule (#508).

## Consequences

- **Staging must stand still during a release.** If it moves on before production is approved, the gate fails at once and
  names the files. Release the newer commit instead.
- **A change made on `main` alone blocks the next deploy** until it has gone through `dev` and `staging`.
- **A skipped production job is not a failure.** While the variable is unset, GitHub shows it as skipped.
- **`main` still asks for signed commits.** GitHub signs every squash merge into `dev` and every promotion, and each commit
  that reached `staging` since 2026-08-31 is signed. An unsigned commit on `staging` would block a release.
- **The steps are in** [`release-to-main.md`](../../how-to/ci-cd/release-to-main.md).

## Enforcement

- `__tests__/unit/staging-commit.test.ts` runs the script on real repositories: the restart, two releases in a row, a
  change on `main` alone, and a staging that moved on.
- `__tests__/unit/ci-workflow-shape.test.ts` holds the gate to the script, and the production job to the variable.
- The ruleset is a setting on GitHub. [`branch-protection.md`](../../reference/branch-protection.md) records it.
