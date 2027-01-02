# Run a security audit

A full audit runs every quarter
([framework](../../reference/security/security-audit-framework.md)), in five steps. In Claude Code, the
`/security-audit` skill follows this page. The quick check before a release is another thing: the
[release SOP](./release-delta-sop.md), or `/security-gate`.

Two rules hold throughout:

- **Everything you write is public.** Read
  [What is public](../../reference/security/evidence-standard.md#what-is-public) before you record a finding.
- **The audit fixes nothing in the API.** Each finding is a task of its own. What it may fix is itself: a test
  step that is wrong or missing.

## 1. Start

1. Read `docs/internal/audits/security/index.md` for the last completed run, and what it left open. A run that
   is planned or in progress is not one to compare with.
2. Create the record on a new branch, dated the day the audit starts:

   ```bash
   npm run security:audit:init -- --date YYYY-MM-DD
   ```

   Its checklist and control matrix have one row for each control of the master checklist.

3. Add the run to the index as `In progress`. A fork has no index: create it with the columns
   `Audit Date`, `Folder`, `Type`, `Status` and `Highlights`.
4. Start a local stack in a fresh clone
   ([Test the security controls](./test-the-security-controls.md#start-a-local-stack)). Note the commit you
   audit.

## 2. Plan

In `audit-plan.md`, write the commit, the scope, who does what, and the tools with their exact versions. Split
the controls so that each has one person or reviewer, and nobody reviews a part they have just changed. Compare
`threat-model.md` with the last run's, and add what the API has gained since: routes, roles, jobs, services.

## 3. Assess

1. Run every gate of `.claude/rules/workflow.md`, the security ones included, and record each by name.
2. Take each control in turn. Test it by its steps in
   [Test the security controls](./test-the-security-controls.md), or by its Verification Method where it has
   none yet. Then write those steps.
3. Check every finding yourself, against the running API, before it counts. What a tool or a reviewer reports is
   a claim.
4. Grade it by the [risk model](../../reference/security/risk-scoring-model.md). Tell the owner of a Critical or
   High when it is confirmed.

## 4. Record

1. Give each control a status and its evidence, in the checklist and the control matrix. One that passes needs
   evidence too.
2. Write each finding in `findings-log.md`, public or private, and each public one in `remediation-plan.md`. A
   private one goes to the owner and an advisory first.
3. Carry over what the last run left open, and what `SECURITY.md` accepts. Say whether each still holds.
4. Show the owner the list of public findings. File an issue for each one they confirm, with the severity
   label of the risk model.

## 5. Close

1. Fill in the other files. `decisions.md` and `incidents.md` may say `None`, and no file is left as the template
   made it.
2. Set the run to `Completed` in the index. The framework test then checks its records.
3. Run `npm run test:unit:security-framework`.
4. Search the whole diff and the pull request's text for the title and the place of each private finding, and
   for tokens, addresses and ids.

## The scripts

Scripts live in `scripts/security/` and run from the repository root, after `npm ci`. The list is in
[Commands](../../reference/commands.md).

To replace a run's files with the templates again, which discards what was written in them:

```bash
npm run security:audit:init -- --date YYYY-MM-DD --force
```

### Run Security Delta Checks

Run dependency + static guardrail checks and write machine-readable output:

```bash
npm run security:delta:check -- --output tmp/security/security-delta-report.json --audit-raw tmp/security/npm-audit-production.json
```

Outputs:

- `tmp/security/security-delta-report.json`
- `tmp/security/npm-audit-production.json`

### Evaluate CI Gate Policy

Evaluate findings against soft-gate rules:

```bash
npm run security:gate:evaluate -- --input tmp/security/security-delta-report.json --policy docs/reference/security/ci-gate-policy.json --output tmp/security/security-gate-result.json
```

Output:

- `tmp/security/security-gate-result.json`

Behavior:

- Exit code `0`: pass
- Exit code `1`: blocked by an unresolved High/Critical finding, or nothing could be judged

### Run Delta + Gate Together

Shortcut command:

```bash
npm run security:delta:gate
```

Use this before creating PRs that touch security-sensitive code.

### Validate Framework Test Cases

Run the reusable framework validation suite (template completeness, schema conformance, and gate-policy simulation):

```bash
npm run test:unit:security-framework
```

Use this whenever you change:

- `scripts/security/*`
- `docs/reference/security/audit-run-template/*`
- `docs/reference/security/ci-gate-policy.json`

### How To Read Results Quickly

From `tmp/security/security-delta-report.json`:

- `summary.totalFindings`
- `summary.severityCounts`
- `summary.accepted`: how many are on the list of accepted findings
- `summary.unresolvedHighCritical`: all of them, accepted ones included

From `tmp/security/security-gate-result.json`:

- `passed`
- `blockingFindings[]`
- `backlogWarnings[]`

## Troubleshooting

### Error: invalid or missing date

Cause: date not in `YYYY-MM-DD`.

Fix:

```bash
npm run security:audit:init -- --date 2026-03-01
```

### Gate fails on High/Critical

Cause: unresolved high/critical findings.

Fix:

- Remediate finding, then re-run `npm run security:delta:gate`.
- If a package has no fix yet, a High can be accepted for at most 90 days:
  [`security-exceptions-policy.md`](../../reference/security/security-exceptions-policy.md).

### The list of accepted findings cannot be used

Cause: an entry in `docs/reference/security/accepted-findings.json` is incomplete. The message names it and what is wrong.

Fix: complete it, as [`security-exceptions-policy.md`](../../reference/security/security-exceptions-policy.md) says, and run
the check again.

### The dependency scan did not run

Cause: `npm audit` gave no scan in three tries. The message names the reason, and npm's own answer is in
`tmp/security/npm-audit-production.json`.

Fix:

- If npm's registry is down, wait and run it again. In CI, re-run the job.
- Do not look for a vulnerable package: the packages were not checked.

### No output file generated

Cause: wrong path or command failed early.

Fix:

- Confirm script output path arguments.
- Check command stderr.
- Re-run from repo root.

## Safe Practices

- Do not edit gate policy ad-hoc to force passing CI.
- Do not mark findings as fixed without rerunning scripts.
- Do not put secrets or exploit payload details in `portfolio-summary.md`.

## Related Docs

- Test steps by control: `docs/how-to/security/test-the-security-controls.md`
- Junior framework overview: `docs/how-to/security/security-framework-junior-guide.md`
- Framework lifecycle: `docs/reference/security/security-audit-framework.md`
- Master checklist: `docs/reference/security/security-audit-master-checklist.md`
