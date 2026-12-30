# ADR-0156 — One command removes the example from a fork

- **Status:** Accepted
- **Date:** 2026-12-30
- **Related:** builds on [ADR-0128](./adr-0128-a-fork-drops-the-example-domain-with-a-migration.md), whose migration the command adds, and
  on [ADR-0051](./adr-0051-fork-proven-in-ci.md): a fork is proven by running one
- **Origin:** issue #562 (finding L45 of the dated run of 2026-12-28; #550); the owner chose one command over a longer list of steps on
  2026-12-30

---

## Context

Metrics, their logs, settings, categories and charts are the example of this template. The fork tutorial listed what to delete, and the
shared files to edit by hand. A fork that followed it was left with 11 failing unit tests, about 30 files that no longer compiled, and a
deploy check that asked for `/metrics`.

A list in a document goes stale without anyone seeing it: a new route, test or type of the example adds a line that nobody writes down.

## Decision

1. **`node scripts/remove-example-domain.mjs` removes the example from a renamed fork.** It deletes the example's files, takes its lines out
   of the shared ones, adds the migration of ADR-0128, regenerates the API description and formats what it changed.
2. **What is wholly the example's is one list, `EXAMPLE_PATHS`, in the script.**
3. **In a shared file, the example's lines stand between two comments,** `// example-domain:start` and `// example-domain:end`, or the same
   after a `#`. The script removes what is between them and understands nothing else of the code.
4. **It changes nothing when it refuses:** in a project that still has the template's name, has uncommitted changes, is no git repository
   or has no dependencies installed, and on a pair of comments that does not close.
5. **What is left passes every gate, and a job proves it.** `fork-smoke.yml` makes a fork, runs the command, and runs the gates on every pull
   request into `dev`. A unit test names the file at once when a base file imports the example.
6. **A test of the base does not use the example.** One that needs a route, a queue or a row takes the base's.

## Options considered

- **Move all example code out of the shared files,** so that deleting folders is enough. Rejected: routes, models, jobs and API
  descriptions would each need a way to register themselves, a far larger change to code that works, and one a reader has to follow.
- **Edit the shared files by pattern.** Rejected: a pattern that stops matching removes nothing, and says nothing.
- **A longer list in the tutorial.** Rejected by the owner: about 55 shared files to edit by hand, and it goes stale like the last one.
- **A second branch of the template without the example.** Rejected: each change would have to be merged into both.

## Consequences

- About 55 shared files carry the comments. New example code in one of them needs a pair.
- Lakira runs none of this: comments change no behaviour, and the API description is the same byte for byte.
- `architecture.test.ts` names the seven imports of another feature's models, where it counted them.
- The analytics rate limiter and the example's settings stay in a fork, unused. The tutorial names them.
- A fork that pulls a later upstream change to the example's files or marked lines gets a conflict, and leaves that change out.
