# Issue tracker

**Purpose:** what the GitHub labels and issue forms of this repository mean, and how a fork gets
them.
**Owner:** whoever changes `.github/labels.json` or `.github/ISSUE_TEMPLATE/`.

The tracker is defined in the repository
([ADR-0084](../explanation/decisions/adr-0084-open-work-moves-to-github-issues.md)). It is the
same setup as lakira-frontend's, adapted to this repository's register.

Every task starts from an issue ([ADR-0085](../explanation/decisions/adr-0085-every-task-starts-from-an-issue.md)).
The debt register's open rows became issues #232 to #262 on 2026-10-29; the
[frozen register](../internal/initiatives/backend-debt-register/register.md) maps each `B-NN` and
`O-NN` to its issue. Gaps kept on purpose are in [`known-gaps.md`](known-gaps.md), not in issues.

## What's next

The first open issue labelled `state:ready`, by the lowest `tier:`, then the lowest `sev:` (none
sorts after P3), then the lower number (`backend-debt-register` D-12):

```bash
gh issue list --state open --label state:ready --json number,title,labels
```

A higher-ranked issue that waits on someone is a gap worth naming; `type:decision` issues are the
owner's open questions. A pull request that finishes an issue says `Closes #N`.

## Labels

`.github/labels.json` is the whole set. An issue carries one `type:` label, and one each of
`tier:`, `sev:` and `state:` once it is triaged.

| Label                           | Means                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `type:task`, `type:bug`         | Work to do; something that does not work as it should                                                           |
| `type:decision`                 | A question the owner must answer first; the register's `O-NN` rows                                              |
| `tier:1` to `tier:5`            | The register's ranking tiers, defined in its [D-01](../internal/initiatives/backend-debt-register/decisions.md) |
| `sev:P1`, `sev:P2`, `sev:P3`    | The severity the source graded. Ungraded work has none                                                          |
| `state:ready`                   | Nothing blocks it                                                                                               |
| `state:owner`, `state:frontend` | Waiting on the owner's decision, or on lakira-frontend                                                          |
| `state:upstream`                | Waiting on a package's maintainers                                                                              |
| `state:unexplained`             | Seen, not reproduced or explained; a sighting with evidence is what moves it                                    |
| `state:deferred`                | Considered and set aside until something changes, such as a row kept on purpose                                 |

## Forms

New issues open from a form; blank issues are off (`.github/ISSUE_TEMPLATE/config.yml`).

| Form     | Labels it applies              | Asks for                                                 |
| -------- | ------------------------------ | -------------------------------------------------------- |
| Task     | `type:task`                    | Why, the source, acceptance criteria, a size             |
| Bug      | `type:bug`                     | What happened, what was expected, steps, the environment |
| Decision | `type:decision`, `state:owner` | The question, the options, what it blocks                |

Two issues open themselves ([ADR-0135](../explanation/decisions/adr-0135-staging-is-checked-every-day.md)): "Staging is not
working", while staging fails its daily check, and "The daily staging check could not run", when that check failed before
it reached staging. The next passing check closes both, so do not close them by hand.

A security problem is never an issue: the form chooser links to private vulnerability reporting,
as [`SECURITY.md`](../../SECURITY.md) says. Pull requests open with
`.github/pull_request_template.md`, which asks for the gates by name.

## Syncing the labels

```bash
npm run labels:sync                  # print the plan, write nothing
npm run labels:sync -- --apply       # create, update and delete
```

It needs the GitHub CLI signed in with the `repo` scope, and acts on `gh`'s current repository
unless `--repo owner/name` says otherwise. A label `labels.json` does not list is deleted, and
deleting a label removes it from every issue and pull request carrying it, so read the dry run
first. `__tests__/unit/github-tracker.test.ts` checks the file and the forms in the unit gate.

## In a fork

Forking copies `.github/` but not the labels. After `scripts/bootstrap-fork.sh`, which renames the
repository in the form chooser's security link and in `SECURITY.md`:

1. Change the owner in those two links from `dimaszisby` to yours, with the other files
   [`fork-and-rebrand.md`](../tutorials/fork-and-rebrand.md) lists in step 3.
2. Turn on private vulnerability reporting in the fork's settings (Security, then "Private
   vulnerability reporting").
3. Run `npm run labels:sync -- --apply` once.
