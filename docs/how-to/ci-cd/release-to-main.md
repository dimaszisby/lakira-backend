# Release to `main`

Take what staging runs to `main`. Only the owner does this. The reasons are in
[ADR-0161](../../explanation/decisions/adr-0161-a-release-is-checked-by-its-files-and-main-starts-from-staging.md).

A release deploys nothing while `PRODUCTION_DEPLOY_ENABLED` is unset. Before you set it, go through
[`environments.md` § 6](../../reference/environments.md#6-production-environment-not-yet-provisioned).

## Once: start `main` from `staging`

Skip this if the second command prints a commit: the two branches then share history already.

```bash
git fetch origin main staging
git merge-base origin/main origin/staging
```

This is the one force-push to `main`. Claude's hooks refuse it, so run it in a terminal of your own.

1. **Keep the old commit under a tag.**

   ```bash
   git push origin origin/main:refs/tags/archive/main-initial-commit
   ```

2. **Turn the ruleset off.** On GitHub: Settings, Rules, Rulesets, `main (release gate)`. Set "Enforcement status" to
   Disabled, and save.

3. **Set `main` to staging's commit.** Git refuses if `main` is no longer at the commit you fetched.

   ```bash
   git push --force-with-lease=main:origin/main origin origin/staging:refs/heads/main
   ```

4. **Turn the ruleset on again.** Set it back to Active. Under "Require status checks to pass", untick "Require branches
   to be up to date before merging". Save.

5. **Check it.** The first line prints a commit now. The second prints `active` and `false`.

   ```bash
   git fetch origin main && git merge-base origin/main origin/staging
   gh api repos/:owner/:repo/rulesets/12742824 --jq '.enforcement, (.rules[] | select(.type == "required_status_checks").parameters.strict_required_status_checks_policy)'
   ```

The push starts the pipeline on `main`. Its tests run, and the two production jobs are skipped.

## Each release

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

## When the gate fails

| It says                                                               | Do this                                                                                          |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `main does not hold what staging runs`, and staging has moved on      | Release again from `staging`                                                                     |
| `main does not hold what staging runs`, and `main` has its own change | Take the change through `dev` and `staging`, then release again                                  |
| `deployed release matches expected commit` failed                     | Staging isn't running its newest commit. Look at its last run, then run the production job again |
