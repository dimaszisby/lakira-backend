# GitHub Branch Protection And Security Settings

**Last updated:** 2027-01-02 (`main`, the release tags and the security settings); the rest 2026-08-30
**Context:** Solo developer project — rules focus on CI gates and accidental self-destruction prevention, not team review workflows.
**Verification:** the tables below were read back from the live API on 2026-08-30, and `main`'s again on 2027-01-02, after "up to date" was turned off. The [release tags](#release-tags) and the [security settings](#security-settings) were read back on 2027-01-02, after the owner turned them on (#508). Re-check with the commands in [Verifying this document](#verifying-this-document).

---

> [!NOTE]
> **`main` was started again from `staging` on 2027-01-01** (#254,
> [ADR-0161](../explanation/decisions/adr-0161-a-release-is-checked-by-its-files-and-main-starts-from-staging.md)). Before that,
> `main` held one commit that shared no history with `staging`, so no release pull request could be opened. That commit is kept as
> the tag `archive/main-initial-commit`. To release, follow [release to `main`](../how-to/ci-cd/release-to-main.md).

---

## Branch Hierarchy

```
feature-branch → dev → staging → main
```

All changes must flow in this direction. Never PR directly into `staging` or `main` from a non-dev branch. If a hotfix lands directly on `staging`, cherry-pick it back to `dev` immediately to prevent divergence.

---

## Rulesets

The three branch rulesets and the one for release tags are **Active** with an **empty bypass list** — the rules apply to the repo owner too.

### `dev` — integration gate

| Rule                             | Setting                                                    | Why                                                                                                                         |
| -------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Require linear history           | ON                                                         | Feature branches are squashed in — keeps dev history clean                                                                  |
| Allowed merge methods            | Squash                                                     | Squash only, as of 2026-08-30 — see [merge methods](#key-design-decision-squash-for-featuredev-merge-commit-for-promotions) |
| Require a pull request           | ON                                                         | Ensures CI runs before anything lands on dev                                                                                |
| Required approvals               | 0                                                          | Solo dev — [see rationale](#solo-developer-rationale)                                                                       |
| Require conversation resolution  | ON                                                         | Unresolved review threads block the merge                                                                                   |
| Extra approval, unattributed PRs | ON (inert)                                                 | No-op at 0 approvals — [see rationale](#solo-developer-rationale)                                                           |
| Required CI checks               | Lint & Typecheck, Unit & Integration Tests, contract_local | [Two more are pending](#pending-changes); `Unit & Integration Tests` is a gate over two jobs (ADR-0081)                     |
| Require branches up to date      | OFF                                                        | Would serialise every merge; `dev` favours throughput                                                                       |
| Restrict deletions               | ON                                                         | `dev` cannot be deleted                                                                                                     |
| Block force pushes               | ON                                                         | Prevents accidental history rewrites                                                                                        |
| Require signed commits           | OFF                                                        | [See rationale](#solo-developer-rationale)                                                                                  |

### `staging` — promotion gate

| Rule                             | Setting                                                    | Why                                                                                       |
| -------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Require linear history**       | **OFF**                                                    | Must be OFF — merge commits are required for promotion branches to preserve git ancestry  |
| **Allowed merge methods**        | **Merge commit**                                           | Preserves shared history between dev and staging; prevents conflicts on future promotions |
| Require a pull request           | ON                                                         | Audit trail for every promotion                                                           |
| Required approvals               | 0                                                          | Solo dev — [see rationale](#solo-developer-rationale)                                     |
| Require conversation resolution  | ON                                                         |                                                                                           |
| Extra approval, unattributed PRs | ON (inert)                                                 | No-op at 0 approvals                                                                      |
| Required CI checks               | Lint & Typecheck, Unit & Integration Tests, contract_local | Same gate as dev                                                                          |
| Require branches up to date      | OFF                                                        |                                                                                           |
| Restrict deletions               | ON                                                         |                                                                                           |
| Block force pushes               | ON                                                         |                                                                                           |
| Require signed commits           | OFF                                                        |                                                                                           |

### `main` — release gate

| Rule                             | Setting                                                    | Why                                                                                                      |
| -------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Require linear history           | OFF                                                        | Same reason as staging — merge commits needed                                                            |
| Allowed merge methods            | Merge commit                                               | Preserves ancestry from staging                                                                          |
| Require a pull request           | ON                                                         |                                                                                                          |
| Required approvals               | 0                                                          | Solo dev — 1 approval would permanently block self-merges                                                |
| Require conversation resolution  | ON                                                         |                                                                                                          |
| Extra approval, unattributed PRs | ON (inert)                                                 | No-op at 0 approvals                                                                                     |
| Required CI checks               | Lint & Typecheck, Unit & Integration Tests, contract_local |                                                                                                          |
| Require branches up to date      | OFF                                                        | `staging` never has `main`'s merge commits, so every release after the first would be blocked (ADR-0161) |
| Restrict deletions               | ON                                                         |                                                                                                          |
| Block force pushes               | ON                                                         |                                                                                                          |
| Require signed commits           | ON                                                         | Narrower than it sounds — [see rationale](#solo-developer-rationale)                                     |

### Release tags

The ruleset `release tags` covers every tag that starts with `v`
([ADR-0162](../explanation/decisions/adr-0162-releases-are-numbered-on-dev-and-tagged-on-main.md)).

| Rule               | Setting | Why                                                          |
| ------------------ | ------- | ------------------------------------------------------------ |
| Restrict updates   | ON      | A release tag always names the commit that was released      |
| Restrict deletions | ON      | A deleted tag could be made again on another commit          |
| Restrict creations | OFF     | The `Release` workflow creates the tag, or the owner by hand |

To remove a wrong tag, switch the ruleset off, delete the tag, and switch the ruleset on again.

### Stale ruleset

Ruleset `11838021`, **"Protect main & develop (contract gate)"**, is present but **disabled**. It predates the three branch rulesets and targets a `develop` branch that does not exist. Safe to delete; kept only because deleting it is not urgent.

---

## Security settings

GitHub keeps these outside the code, so **a fork starts without them**.

| Setting                                | Value                                            | Why                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependabot alerts                      | ON                                               | A flaw found later in a package we already use shows up by itself. What to do with one: [`dependency-policy.md`](./security/dependency-policy.md) |
| Dependabot security updates            | OFF                                              | Packages are updated by hand, a week after their release                                                                                          |
| Secret scanning                        | ON                                               | Finds a key that reached the repository, in its history too. It knows the keys of common services, not every secret                               |
| Push protection                        | ON                                               | Refuses a push that holds such a key                                                                                                              |
| Default workflow token                 | Read                                             | A new workflow can change nothing unless it asks for it                                                                                           |
| Actions may create pull requests       | ON                                               | `promote-dev-to-staging.yml` opens the promotion pull request                                                                                     |
| Actions must be pinned by full commit  | ON                                               | A run that names an action by its tag fails ([ADR-0145](../explanation/decisions/adr-0145-a-secret-reaches-one-step-and-an-action-is-pinned.md))  |
| Environment `production`, reviewer     | The owner, who may approve a deploy they started | The approval before a production deploy. With one person, anything stricter would block every deploy                                              |
| Environment `production`, branches     | `main` only                                      | No other branch can deploy to production                                                                                                          |
| Environment `production`, admin bypass | ON                                               | GitHub's default. The only admin is also the only reviewer                                                                                        |
| Private vulnerability reporting        | ON                                               | [`SECURITY.md`](../../SECURITY.md) sends reporters there                                                                                          |

### Setting them again

For a fork. After one setting was lost, run only its command. You need to be an admin of the repository. Run the commands from
its folder, and stop at the first error. They cover the table above and the release tags, not the three branch rulesets: set those by hand, from the
tables under [Rulesets](#rulesets).

Three things to know first:

- **Delete the template's release tags before the last command,** if your copy has them
  ([fork guide](../tutorials/fork-and-rebrand.md)). Afterwards, GitHub refuses it.
- **Merge the pinned workflows into every branch first.** Otherwise a workflow that still uses a tag fails.
- **A private repository needs a paid plan for some of them.** GitHub's documentation, read on 2027-01-02, asks for GitHub Pro
  or Team for the rulesets and for limiting an environment to a branch, an organization on GitHub Team with Secret Protection
  for secret scanning and push protection, and GitHub Enterprise for the reviewer. Without the reviewer, **nothing asks before
  a production deploy**.

```bash
# Dependabot alerts
gh api --silent -X PUT repos/{owner}/{repo}/vulnerability-alerts

# Secret scanning and push protection
gh api --silent -X PATCH repos/{owner}/{repo} \
  -f 'security_and_analysis[secret_scanning][status]=enabled' \
  -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled'

# The default workflow token
gh api --silent -X PUT repos/{owner}/{repo}/actions/permissions/workflow \
  -f default_workflow_permissions=read -F can_approve_pull_request_reviews=true

# Actions pinned by commit
gh api --silent -X PUT repos/{owner}/{repo}/actions/permissions \
  -F enabled=true -f allowed_actions=all -F sha_pinning_required=true

# The production environment, with yourself as the reviewer, for main only
gh api --silent -X PUT repos/{owner}/{repo}/environments/production \
  -F prevent_self_review=false \
  -f 'reviewers[][type]=User' -F "reviewers[][id]=$(gh api user --jq .id)" \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api --silent -X POST repos/{owner}/{repo}/environments/production/deployment-branch-policies \
  -f name=main -f type=branch

# Private vulnerability reporting
gh api --silent -X PUT repos/{owner}/{repo}/private-vulnerability-reporting

# Release tags can't be moved or deleted
gh api --silent -X POST repos/{owner}/{repo}/rulesets \
  -f name='release tags' -f target=tag -f enforcement=active -F 'bypass_actors[]' \
  -f 'conditions[ref_name][include][]=refs/tags/v*' -F 'conditions[ref_name][exclude][]' \
  -f 'rules[][type]=update' -f 'rules[][type]=deletion'
```

Then read them back, as below: a setting has changed once GitHub says so.

---

## Solo-developer rationale

These settings look like gaps in a team repo and are deliberate here. Lakira FE and BE are developed and maintained by one person; this section exists so audits stop re-flagging them.

**Required approvals: 0 on all three branches.** A non-zero count would permanently block self-merges — GitHub does not let you approve your own PR. The CI gates, not review, are the real quality bar. Revisit if a second maintainer joins.

**Extra approval for unattributed Copilot PRs: ON but inert.** GitHub applies this only "if a non-zero approval count is required", so at 0 approvals it does nothing. Left enabled deliberately: it costs nothing and starts working automatically if the approval count is ever raised.

**Signed commits: OFF on `dev` and `staging`.** Local signing setup is overhead that buys little when one person holds the only key.

**Signed commits: ON for `main` — but understand what it buys.** All authoring happens on feature branches and enters at `dev`, unsigned. A `staging → main` merge commit is created and signed by _GitHub's_ key, not the author's. So the rule attests to GitHub's key on one merge commit while every authored commit beneath it is unsigned. Its real value is narrow but genuine: it blocks unsigned **direct pushes** to `main`. It is not "the release branch is signed".

---

## Key Design Decision: Squash for feature→dev, Merge commit for promotions

**Feature branches → dev:** Use squash. Condenses 10 WIP commits into 1 clean commit on dev. Linear history stays readable.

**dev → staging → main:** Use merge commit. This is critical — squash merge on a promotion branch erases the shared git ancestry between the two branches. Every subsequent promotion PR will show conflicts on all files that differ, even if the content is identical. Merge commits preserve the ancestry so git knows exactly what's already been merged.

**The symptom of getting this wrong:** Every `dev → staging` PR shows conflicts on docs files even though nothing actually changed. Requires a `conflict/` temp branch workaround for every single promotion. This was the original problem with the GPT-5.3-generated setup.

### Why `Rebase` was removed from `dev` (2026-08-30)

`dev` allowed Squash **and** Rebase until 2026-08-30. Rebase was dropped as redundant and
mildly harmful:

- **Redundant.** For a one-commit branch, squash produces the same single commit. Rebase
  offered nothing squash did not, while for a multi-commit branch it replayed every commit
  onto `dev` — the opposite of what an integration branch wants.
- **It was the only path that landed unvalidated subjects on `dev` verbatim.** commitlint
  runs from a bypassable local hook and, until `Commit Lint`, never ran in CI.
- **Often unavailable anyway.** Branches here routinely carry `Merge branch 'dev'` commits,
  which GitHub's rebase-merge cannot cleanly replay.

`Require linear history` stays ON: squash-only already guarantees it, and the rule keeps a
merge commit from being pushed directly.

### Why commit subjects need a CI gate

`squash_merge_commit_title` is `COMMIT_OR_PR_TITLE`. On a multi-commit PR that resolves to the **PR title** — which the local `commit-msg` hook never sees, because it validates the feature-branch commits that squashing then collapses away. Squash makes `dev` history _deterministic_; it does not make it _validated_.

That gap is what the `Commit Lint` job (`.github/workflows/commit-lint.yml`) closes. It lints the PR title on every PR, and additionally lints branch commits on PRs targeting `dev`, where new commits actually enter.

It deliberately does **not** lint commit ranges on promotion PRs. Verified reasons:

- `dev → staging` fails on pre-existing history: `chore(dev-env): make local setup work from a fresh clone` begins with a space (`header-trim`, `subject-empty`, `type-empty`) — the mangled commit from the heredoc incident recorded in `.claude/rules/workflow.md`. Immutable without rewriting a shared branch.
- `staging → main` carries the same commits once more.

---

## Pending changes

Recommended, **not yet applied**. Delete each entry as it lands.

1. **Add `Security Delta Checks` as a required check on all three branches.** It is not required anywhere, yet it hard-fails (`Enforce security gate result` → `exit 1`) and the test jobs and `contract_local` all `needs:` it. If it fails, they are **skipped**, and GitHub counts skipped required checks as passing. Since ADR-0081, `Unit & Integration Tests` is a gate job that runs `if: always()` and fails when its suites did not succeed, skipped included, so that check can no longer pass this way; `contract_local` still can.
2. **Add `Commit Lint` as a required check on all three branches**, once `.github/workflows/commit-lint.yml` has reported once on a PR. (A required check that has never reported leaves PRs pending forever.)
3. **Delete the disabled `Protect main & develop (contract gate)` ruleset.**

---

## Verifying this document

Live state, all rulesets, one command:

```bash
for id in $(gh api repos/:owner/:repo/rulesets --jq '.[].id'); do
  gh api "repos/:owner/:repo/rulesets/$id" --jq \
    '"=== \(.name) [\(.enforcement)] ===", (.rules[] | "  \(.type): \(.parameters // {} | tostring)")'
done
```

The security settings. The first command prints `204` when the alerts are on, and `404` when they are off:

```bash
gh api -i repos/{owner}/{repo}/vulnerability-alerts 2>/dev/null | head -1
gh api repos/{owner}/{repo} --jq '.security_and_analysis | map_values(.status)'
gh api repos/{owner}/{repo}/actions/permissions
gh api repos/{owner}/{repo}/actions/permissions/workflow
gh api repos/{owner}/{repo}/private-vulnerability-reporting
gh api repos/{owner}/{repo}/environments/production --jq '{can_admins_bypass, reviewers: [.protection_rules[].reviewers[]?.reviewer.login]}'
gh api repos/{owner}/{repo}/environments/production/deployment-branch-policies --jq '[.branch_policies[].name]'
```

Promotion-chain health:

```bash
git fetch origin dev staging main
git merge-base origin/dev origin/staging   # expect a SHA
git merge-base origin/staging origin/main  # expect a SHA
```

---

## Conflict Resolution (if it happens again)

If `dev` and `staging` diverge (e.g. a hotfix was applied directly to staging):

```bash
# Create a temp branch from staging
git checkout -b promote/dev-to-staging origin/staging

# Regular merge (not squash) — preserves ancestry
git merge origin/dev

# Resolve conflicts (keep dev's versions for docs)
git checkout --theirs <conflicting-files>
git add <conflicting-files>
git commit

# Push and open PR to staging
git push origin promote/dev-to-staging
```

Open PR: `promote/dev-to-staging → staging`. A pull request into `staging` runs no CI of its own
(ADR-0113), so start the required checks on the branch by hand, and merge once they pass:

```bash
gh workflow run backend-ci.yml --ref promote/dev-to-staging
```

Only `backend-ci.yml` is needed: its jobs are the required checks. After merging, delete the temp
branch.
