# Claude Lessons — Lakira Backend

Persistent record of corrections and patterns learned on this project.
Updated after any correction per `.claude/rules/workflow.md`.

---

<!-- Entries added below as lessons are learned. Format:
## [YYYY-MM-DD] <short title>
**Mistake**: what went wrong
**Rule**: the pattern to follow instead
**Why**: reason / context
-->

## [2026-04-22] Regenerate OpenAPI spec and update tests after endpoint schema changes

**Mistake**: Removed `metricId` from the request body schema but (1) did not regenerate the OpenAPI spec, causing a typecheck failure in CI, and (2) did not update unit tests that still passed `metricId` in `req.body` instead of `req.params`.
**Rule**: After any change to endpoint structure (params, body, query, response shape):

1. Run `npm run docs:openapi:generate` and commit the updated spec.
2. Update all unit and integration tests — check mock `req` objects for any field that moved (e.g. body → params) and update assertions accordingly.
   **Why**: `openapi-schemas.ts` examples must match the current Zod schema shape or typecheck fails. Unit test `req` mocks must reflect the actual request structure or controller assertions will fail. Both are CI gates.

## [2026-04-22] Never PR directly into staging — all changes must flow through dev first

**Mistake**: Hotfixes (Render TLS fix, security tightening) were PR'd directly into `staging`, causing it to diverge from `dev`. The next `dev → staging` merge produced conflicts across CI config, security docs, and `package-lock.json`.
**Rule**: All changes must flow `feature-branch → dev → staging → main`. If a hotfix is applied directly to `staging`, immediately cherry-pick it back to `dev` so the branches don't diverge.
**Why**: Once `staging` has commits `dev` has never seen, every future `dev → staging` PR will have conflicts. With both branches protected (no direct push, no merge commits), resolving this requires a temp `conflict/` branch, squash merge, and a replacement PR — all avoidable overhead.

## [2026-04-22] Resolving conflicts between two protected branches

**Mistake**: Tried to push conflict resolution directly to `staging` and `dev` — both rejected because they require PRs and no merge commits.
**Rule**: When two protected branches conflict, use a temp branch:

1. `git checkout -b conflict/<name> origin/<base-branch>`
2. `git merge --squash origin/<head-branch>`
3. Resolve conflicts, commit (regular commit, not a merge commit)
4. `git push origin conflict/<name>`
5. Open a PR from `conflict/<name>` → `<base-branch>` and close the original conflicted PR
   **Why**: Protected branches block direct pushes and merge commits. A squash commit on a temp branch is the only path that satisfies both constraints.

## [2026-04-22] Never compact or reformat security audit docs — they are schema-validated

**Mistake**: Security audit documents (`findings-log.md`, `portfolio-summary.md`, `index.md`, etc.) were manually condensed to reduce token count. This stripped required table columns (`finding_id`, `title`, `domain`, `severity`, etc.) and section headers, breaking the `security-framework.validation.test.ts` CI gate.
**Rule**: Never reformat, condense, or restructure files under `docs/internal/audits/security/`. Their column names, section headers, and table structure are enforced by automated tests.
**Why**: `security-framework.validation.test.ts` validates the schema of live audit docs — required columns, traceability links, portfolio section headers, and index folder references. Any structural change that doesn't match the framework schema fails CI.

## [2026-04-22] Always add an example to OpenAPI path params that use zUUID

**Mistake**: The `{metricId}` path parameter on the dummy endpoint was registered with only `format: uuid`, no example. Schemathesis generated UUIDs that pass `.uuid()` but fail the strict RFC 4122 variant-1 regex in `zUUID` (`[89abAB]` required in group 4), causing 400s in contract tests.
**Rule**: Any path parameter validated by `zUUID` (or any other strict regex rule) must include a concrete `.openapi({ example: "..." })` value in `openapi-docs.ts`. Use the same known-good UUID pattern used elsewhere (`55555555-eeee-4eee-8eee-000000000005`).
**Why**: Schemathesis uses the OpenAPI spec to generate test inputs. Without an example, it generates its own UUIDs from the `format: uuid` hint — these are structurally valid but not guaranteed to satisfy stricter application-level regex patterns.

## [2026-08-23] A dependency timeout at startup is a client-config suspect before it is a platform suspect

**Mistake**: A Render staging deploy died repeatedly on `Connection timeout` from `@redis/client`.
After confirming the URL, region, and instance status were all correct, I concluded the cause was
Render free-tier instances lacking private-network access to Key Value — a platform-policy theory I
could not test. The actual cause was local to the code: the first connect takes ~15s on a cold
instance, past node-redis's 5s default `connectTimeout`, and `redis-client.ts` calls
`process.exit(1)` from the `error` event handler, killing the process before `reconnectStrategy`
could retry into the success that was seconds away. Proven the moment `REDIS_REQUIRED=false` let the
process survive: `[REDIS] Connected to Redis` appeared 15s after boot.
**Rule**: When a service dies at startup on a dependency, exhaust the client's own configuration —
connect timeouts, retry strategy, and whether error handlers kill the process before retries run —
before advancing any theory about platform networking. Prefer the diagnostic that produces
evidence over the hypothesis that cannot be tested: connecting to the external CloudAMQP URL from
the local machine settled the RabbitMQ question in one command (`403 ACCESS-REFUSED`, stale
credentials), while the untestable Redis theory sent the investigation sideways.
**Why**: `process.exit(1)` inside an `error` handler makes a recoverable, transient failure look
exactly like a hard network block — the retry that would have disproved the theory never runs, so
the logs contain no evidence against it.

## [2026-09-24] A kit checklist is not presented until the user has seen it, through plan mode

**Mistake**: For the `saas-audit-closeout` Lean kit, I wrote the checklist and decisions to disk,
then asked the user to "approve the checklist" while showing only a summary of it. The user had to
ask where the checklist was. I had also skipped plan mode, even though `workflow.md` requires it for
any non-trivial task, and this one had six work items.
**Rule**: For any task of three or more steps, enter plan mode before drafting the kit, and present
the checklist's acceptance criteria and work items through `ExitPlanMode`, in full rather than as a
summary. A file path is not a presentation. The approval pause in § Task Flow is the plan-mode exit.
**Why**: The pause after the checklist is the cheapest point to catch the wrong thing being built,
and it only works if the user can see what they are approving. Reading my own checklist back in plan
mode turned up two template violations (gate commands copied in, integration tests wrongly skipped)
that the summary had hidden.

## [2026-10-22] Gates run on the tree the commit will hold, not on a tree missing a handed-over file

**Mistake**: A hook blocks edits to `docker-compose.yml`, so on `fix/proxy-trust-and-xss-clean`
I wrote the change to `.git/docker-compose.yml-<branch>` and handed it over as a `cp`. I ran every
gate before that copy, so the unit suite read the old compose file and passed.
`compose-ports.test.ts` pins the published ports and failed in CI on PR #206, in the unit job
and in Fork Smoke.
**Rule**: When a change goes through a handed-over copy (a protected compose file, a workflow),
find what reads that file (`grep -rn "<filename>" __tests__ scripts .github`) and run those tests
against the staged copy before the handover, by pointing them at it or by running the gates after
the owner has run the `cp`. Say which in the gate report.
**Why**: The hook protects the file from my edits, not from my tests. A gate run against a tree
that differs from the commit proves nothing about the commit.
**Since 2026-12-27** (#516) there is no copy to hand over: the hook asks the owner before each edit to
a workflow or a Compose file, and the edit lands in the tree the gates run on.

## [2026-11-12] A handoff's "plan mode optional" does not override the rule

**Mistake**: Picking up #286 from a pasted handoff that said "Small; plan mode optional", I cut
the branch, edited three docs and started the gates without entering plan mode. The task had
seven steps, two of them owner handovers. The owner had to ask why. The entry of 2026-09-24 on
`saas-audit-closeout` already names this rule.
**Rule**: `workflow.md` § Plan Mode Default decides, not a handoff note or an earlier approval of
the task. "Approved as the next task" approves what to work on, not how. Three or more steps
means plan mode first, and the plan goes through `ExitPlanMode` before any edit.
**Why**: A handoff is written by a session that cannot see the next one's context, and the
owner's approval of the plan is the step that catches a wrong approach cheaply.

## [2026-12-25] A change to the spec's request rules runs the contract gate before the push

**Mistake**: For #421 I put the pattern `^(?!0000)` on the request dates and left the contract run
to CI, without naming it as skipped in the pull request. The pattern admits `""`, which the API
refuses, and `contract_local` failed on PR #482. My unit test asked only whether the pattern
refuses year 0.
**Rule**: When a request pattern, format, bound or description changes in the spec, run
`npm run test:contract:schemathesis:local:gate` on a seeded throwaway database before pushing, set
up as the `contract_local` job does. State a value's whole form in its pattern, and test that the
API's own schema accepts everything the pattern admits.
**Why**: The coverage phase draws from `pattern` alone and ignores `format`, so a pattern that only
excludes a value admits every other text.

## [2027-01-02] A setting has changed once GitHub says so, not once the step was asked for

**Mistake**: For #254 the owner turned the ruleset of `main` off and on again. I had asked for "up to date" to go off in the
same step, and wrote in `branch-protection.md`, in ADR-0161 and on the issue that it was off, "read back from the live API". My
saved copy of the ruleset said `strict_required_status_checks_policy: true`. It blocked the next release (#584).
**Rule**: After someone changes a setting, read it back (`gh api repos/<owner>/<repo>/rulesets/<id>`) and compare it with the
copy from before, field by field. Name each field that changed. A document says "read back" only for a field that was compared.
**Why**: A step with two parts can be half done and still look finished, and nothing fails until the setting matters.
