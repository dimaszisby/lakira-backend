# Release to `main`

Take what staging runs to `main`. Only the owner does this. The reasons are in
[ADR-0161](../../explanation/decisions/adr-0161-a-release-is-checked-by-its-files-and-main-starts-from-staging.md).

A release with a new version number gets a tag and a release page on GitHub
([ADR-0162](../../explanation/decisions/adr-0162-releases-are-numbered-on-dev-and-tagged-on-main.md)). A release without one is
fine too: it gets neither, and its changes are listed in the next numbered one.

A release deploys nothing while `PRODUCTION_DEPLOY_ENABLED` is unset. Before you set it, go through
[`environments.md` § 6](../../reference/environments.md#6-production-environment-not-yet-provisioned).

## Number the release

Do this before the steps below, on a new branch from `dev`.

1. **Set the number and write the changelog:**

   ```bash
   npm run release:prepare -- minor
   ```

   | Use     | When                                                                       | From 0.2.0 |
   | ------- | -------------------------------------------------------------------------- | ---------- |
   | `patch` | It only fixes things                                                       | 0.2.1      |
   | `minor` | It adds something or, below 1.0.0, changes how something works             | 0.3.0      |
   | `1.0.0` | Real users are on production. From then on, a breaking change uses `major` | 1.0.0      |

2. **Read the new part of `CHANGELOG.md`.** It is made from the commit titles, and you may correct it. Leave the comment under
   the heading: the next release starts its list there.
3. **Commit `CHANGELOG.md`, `package.json` and `package-lock.json`** as `chore(release): 0.3.0`, and open a pull request into
   `dev`. Once it is merged, promote it to `staging` as usual.

A change that is merged after step 1 can still be in the release. It is then listed in the next one.

## Steps

1. **Check that staging passed on its newest commit,** its smoke tests included:

   ```bash
   gh run list --branch staging --workflow backend-ci.yml --limit 1
   ```

2. **Sign off the security delta:**
   [Workflow B](../security/audit-branch-model.md#workflow-b-release-delta-sign-off-on-staging-mandatory).

3. **Open the pull request:**

   ```bash
   gh pr create --base main --head staging --title "chore(release): promote staging to main" --body "Releases staging to main."
   ```

4. **Merge it with a merge commit** once its checks pass. The ruleset allows nothing else. With the production deploy on,
   promote nothing more to `staging` until production is approved and the gate has passed.

5. **With the production deploy on, approve the run.** The gate compares `main` with staging, and then the deploy starts.

6. **Check the tag,** if the release has a new number. The `Release` workflow makes it within a minute or so:

   ```bash
   gh release list --limit 1
   ```

## When the release gets no tag

Open the failed `Release` run. It says which of these it is:

| It says                                         | Do this                                                                                                     |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GitHub did not create v0.3.0`, with 403 or 404 | Run the two `git` commands it prints, then run the job again. It finds your tag and makes the release page  |
| `v0.3.0 is a tag on another commit`             | Find out whose tag it is. In a fork, it may be the template's: delete it as it says, then run the job again |
| `CHANGELOG.md has no section for 0.3.0`         | The number was set by hand. Number the release with the command above                                       |

The first happens when `dev` has a newer workflow file than the release. GitHub lets no workflow tag such a commit.

## When the gate fails

| It says                                                               | Do this                                                                                          |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `main does not hold what staging runs`, and staging has moved on      | Release again from `staging`                                                                     |
| `main does not hold what staging runs`, and `main` has its own change | Take the change through `dev` and `staging`, then release again                                  |
| `deployed release matches expected commit` failed                     | Staging isn't running its newest commit. Look at its last run, then run the production job again |
