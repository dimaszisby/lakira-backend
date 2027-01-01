# ADR-0162 — Releases are numbered on `dev` and tagged on `main`

- **Status:** Accepted
- **Date:** 2027-01-01
- **Related:** issue #261. Step 4 of [ADR-0084](./adr-0084-open-work-moves-to-github-issues.md). Builds on the releases of
  [ADR-0161](./adr-0161-a-release-is-checked-by-its-files-and-main-starts-from-staging.md). lakira-frontend's ADR-0045 is the
  same decision there
- **Origin:** the owner's choice of numbering on 2027-01-01

---

## Context

Since #254 a release into `main` works, but it has no name. Nobody can say which release is which, or what one added over the
last. `package.json` said `1.0.0` from the first day and was never changed. No release was ever tagged, and nothing runs in
production yet.

lakira-frontend has numbered its releases since October 2026, with a script, a changelog and a workflow that tags `main`. This
repository is also a base for other apps, so what it does here each fork does too.

## Decision

1. **Versions follow Semantic Versioning, and start at `0.1.0`.** `1.0.0` is for the day real users are on production. Until then
   a breaking change moves the middle number.
2. **The number is set on `dev`,** by `npm run release:prepare` in a pull request of its own. It travels through `staging`
   unchanged, so `main` still holds the files staging ran. A release without a new number is allowed, and gets no tag.
3. **`CHANGELOG.md` is written from the commit titles.** Each section records the commit up to which it lists `dev`, and the next
   one starts there. So each change is listed once, also when it was merged while the number waited for its own merge, or went
   out in a release without a number.
4. **A workflow tags `main`.** On each push, `release.yml` tags the pushed commit `v<version>` if that tag is new, and makes the
   release page from the changelog. It holds the repository's only `contents: write`. It runs GitHub's own actions and one script,
   installs no package and reads no secret.
5. **A tag without a release page is not a release.** On the pushed commit, the workflow makes the page. On any other commit it
   fails.
6. **A fork starts at `0.0.0` with an empty changelog.** That number means "no release yet", and is never tagged.

A number marks a release into `main`, not a deploy. The running app still reports its commit
([ADR-0039](./adr-0039-release-identity-and-immutable-artifacts.md)), and the API keeps its own version, `/api/v1`.

## Options considered

**The number**

- **Keep `1.0.0`.** Semantic Versioning uses it for software in production. Each breaking change before the launch would then
  need a new first number.
- **Dates, such as `2027.1.0`.** They say when a release was made, and not whether it breaks something. The frontend would differ.

**The changelog**

- **List what `main` lacks,** as the frontend does. After a release without a number, its changes are never listed.
- **List what came after the commit that set the last number.** A change merged while that commit waited is before it, and
  missing from it.
- **GitHub's generated notes.** They exist only after the release, so nobody reads them in a pull request first.

**The tool**

- **release-please or semantic-release.** Both commit or tag from their own flow, which does not fit three branches that change
  by pull request alone. Both put a third party's code in the job that may write.
- **Tags made by hand.** No workflow would need to write. A forgotten tag would go unnoticed.

**The tag's permission**

- **A token that may change workflows.** It would avoid the limit below. It would also be a secret that can rewrite CI.

## Consequences

- **GitHub sometimes refuses the tag.** A workflow's own token may not make a release on a commit whose workflow files differ from
  the default branch's ([GitHub's documentation](https://docs.github.com/en/rest/releases/releases#create-a-release)). Ours is
  `dev`, and about one commit in ten on it changes a workflow. So a release can be refused when `dev` has moved on. The job then
  fails and prints two commands: the owner pushes the tag, runs the job again, and it makes the page (decision 5).
- **A change can be in one release and listed in the next,** if it was merged after the number was set.
- **The changelog is as good as the commit titles.** Only a `!` in a title marks a breaking change, as in `feat(api)!: …`.
- **The workflow runs on `main` alone,** so its first real run is the first release after this. Its logic is in a script that the
  tests run.

## Enforcement

- `__tests__/unit/release.test.ts` runs the script on real repositories, against a stand-in for GitHub's command line. It also
  checks that the changelog has a section for the current version.
- `__tests__/unit/ci-workflow-shape.test.ts` lists every job that may write, and holds the release job to its one script.
- `__tests__/unit/bootstrap-fork.test.ts` checks where a fork starts.
