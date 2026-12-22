# ADR-0113 — A commit on dev is tested once, on its push, and not again on the promotion PR

- **Status:** Accepted
- **Date:** 2026-12-12
- **Related:** issue #319 (the rest of #286, from the dated run of 2026-11-14); extends
  [ADR-0094](./adr-0094-ci-runs-unit-tests-on-workers-from-a-cached-install.md), which stopped a
  working branch running twice; the promotion workflow of
  [ADR-0090](./adr-0090-ci-is-the-only-path-that-deploys-staging.md)'s pipeline
- **Origin:** the owner's choice on 2026-12-12, made after the first design (below, rejected) was
  checked against the live runs

---

## Context

A push to `dev` runs `Lakira Backend CI`, Image Smoke, Fork Smoke and PRD Drift. When CI passes,
`promote-dev-to-staging.yml` opens the promotion pull request, `dev` into `staging`, or reuses the
open one. The audit of 2026-11-14 found every `dev` commit tested twice while that pull request
was open.

The live runs showed exactly when:

- **A promotion pull request opened by the workflow runs nothing itself.** It is opened by
  github-actions, and GitHub holds a bot-opened pull request's workflows for approval: on #407 all
  five `pull_request` runs sat at `action_required`. Its required checks were green anyway,
  because a check belongs to a commit: the `dev` push run had reported them on the same SHA.
- **The second run comes from the owner's next push.** A later `dev` commit updates the open pull
  request, and that update is the owner's event, so the `pull_request` runs fire. They tested
  a2e70a4, 0979199 and ef8a498 a second time, as merge commits of the same content.

## Decision

1. **CI, Image Smoke, Fork Smoke and PRD Drift no longer run on a pull request into `staging`.**
   Their `pull_request` trigger lists `main` and `dev`. A commit on `dev` is tested once, by its
   push, and the promotion pull request takes its required checks from that run.
2. **The push run still gates the promotion.** `promote-dev-to-staging.yml` is unchanged: it opens
   the pull request only after CI's `dev` push run succeeds.
3. **A pull request into `staging` from any other branch fails closed.** No run reports its
   required checks, so it cannot merge until someone runs the workflows on its branch by hand
   (`workflow_dispatch`).
4. **Commit Lint keeps its trigger.** It lints the pull request's title, which no push can do.

## Options considered

- **Run on the pull request only: drop `push: dev`, and open the promotion on every push.**
  Chosen first and dropped once the runs were read. The pull request the workflow opens runs
  nothing (above), so the first commit after each promotion would have had no checks at all, and
  the promotion would have waited forever.
- **Keep both, and have each job skip itself on the promotion pull request.** A skipped job
  reports a passing check. It can land after a failed push run on the same commit and stand in
  for it, so a red commit could be promoted.
- **Accept the second run.** The repository is public and the minutes cost nothing, but each run
  holds jobs against the 20-job concurrency limit while the owner waits on it.

## Consequences

- **A `dev` commit runs each workflow once.**
- **What lands on `staging` is tested after it lands.** The staging ruleset merges with a merge
  commit whose second parent is `dev`'s tip. While `staging` holds nothing `dev` lacks, which is the
  promotion path, its tree is the one the `dev` push run tested. The run on the pull request's
  merge ref, when it ran, tested that tree before the merge; now the push run on `staging` tests it after,
  and a failure there stops the deploy, not the merge.
- **A pull request into `staging` from any other branch needs a hand-started run:** a hotfix, or
  the temporary branch of the conflict resolution in `docs/reference/branch-protection.md`, which
  now names the command (`gh workflow run backend-ci.yml --ref <branch>`). That is the accepted
  cost: it is not the promotion path, and it fails closed.

## Enforcement

`__tests__/unit/ci-workflow-shape.test.ts`:

- every workflow with a `pull_request` trigger, apart from Commit Lint, lists `dev` and not
  `staging`;
- CI still runs on a push to `dev`, and the promotion still waits for that run's success.

## Links

- `.github/workflows/backend-ci.yml`, `image-smoke.yml`, `fork-smoke.yml`,
  `backend-prd-drift-warning.yml`, `promote-dev-to-staging.yml`
- `audit-2026-11-14.md` § 4, the #286 row
