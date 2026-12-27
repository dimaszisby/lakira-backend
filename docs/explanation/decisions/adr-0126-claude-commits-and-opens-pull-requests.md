# ADR-0126 — Claude commits and opens pull requests; each kind of bug has its own flow

- **Status:** Accepted
- **Date:** 2026-12-23
- **Related:** amends [ADR-0085](./adr-0085-every-task-starts-from-an-issue.md), decision 2
- **Origin:** issue #453

> **Status note (2026-12-26).** Consequences names two changes that do not start from an issue. Decision 3 makes a third: a
> security hole, which starts from a private advisory.
>
> **Status note (2026-12-27).** An approved plan is not enough to change a workflow or a Compose file: the owner is asked
> before each edit (#516). The review before the merge stays as it was. The rule is in `workflow.md` § Protected files.

---

## Context

Claude Code did the work here, and the owner ran every `git commit`, `git push` and
`gh pr create` by hand from prepared files. The rule guarded two things: that nothing reaches `dev`
unreviewed, and that no commit carries the wrong message, as three once did when a pasted heredoc
was recalled from shell history. The `dev` ruleset now guards the first: a pull request, linear
history, no force-push, and the required checks. A message file guards the second, whoever runs the
command.

The rule for bugs contradicted itself. `workflow.md` said "just fix it", and also that every task
starts from an issue the owner confirms, then stops for approval. It did not cover a broken
pipeline on an open branch, an outage or a security hole.

## Decision

The owner chose, on 2026-12-23:

1. **Claude commits, pushes a feature branch and opens its pull request into `dev`,** once the owner
   has approved the plan and the gates pass, without asking again.
2. **The owner chooses the work, approves plans and merges.** The `dev` ruleset asks for no
   approval, so nothing but this rule keeps Claude from merging. Claude never merges or turns on
   auto-merge, force-pushes, pushes to `dev`, `staging` or `main`, skips a hook, or adds
   attribution.
3. **A bug follows one of four flows:**
   - **A normal bug:** Claude files a short issue without asking, writes a failing test, fixes it and
     opens the pull request. It stops for approval only when the fix changes an interface, a data
     shape, a dependency or a security boundary.
   - **Failing CI on an open branch:** fixed on that branch, with no new issue.
   - **An outage:** Claude gives the owner the one smallest change that restores service, and it goes
     out once they agree; the issue, the full review and the incident record follow.
   - **A security hole:** a private advisory, never an issue, because this repository is public.
4. **Any other new finding is still confirmed with the owner** before it becomes an issue, as
   ADR-0085 says.

The rules are in `.claude/rules/workflow.md`, § Commit & PR Ownership and § Bugs.

## Options considered

- **The same permission in every repository:** the owner's global rules then change for
  repositories without these branch rules. They now let a repository's own `CLAUDE.md` allow it, and
  only this one does.
- **Ask before each commit or pull request:** the plan is already approved, and the owner still
  reviews the result before merging.
- **Claude merges once the checks pass:** nobody but Claude would have read the change.
- **No issue for a normal bug,** as GitHub flow allows: ADR-0085's trail from a line of code to its
  reason would have a gap.
- **Approval before every bug fix:** a failing test already states what the fix must do.

## Consequences

- A pull request can appear without the owner running a command. Its author is still the owner's
  account, so it reads as the owner's own.
- An outage fix, and a CI fix on an open branch, are the two changes that do not start from an issue.
- This is a trial in one repository. If it goes wrong, the rule returns to the owner running the
  commands, and this record is superseded.
