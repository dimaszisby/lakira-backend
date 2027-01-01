# Security Release Delta SOP (Pre-Production)

## Purpose

Define the required security checks before any production release or hotfix deployment, and where their result is recorded.

This SOP is mandatory for backend release readiness.

## When To Run

Run this SOP when:

- Releasing to production (`main` or production tag flow).
- Shipping a hotfix directly affecting backend behavior.
- Merging security-sensitive changes (auth/authz, secrets, rate limiting, CI security scripts/policies).

## Required Owners

- Driver: PR author or release owner.
- Reviewer: code owner from `.github/CODEOWNERS`.
- Approver: backend lead/release approver.

## A Release Into `main`

There is nothing to run by hand. CI runs both commands below on the push to `staging`, and again on the release pull request,
where a failure blocks the merge. Read the result of the `staging` run, as
[release to `main`](../ci-cd/release-to-main.md#steps) says.

Run them by hand for the other cases above, or to look into a finding.

## Pre-Run Prerequisites

1. Ensure Node is `24.x`.
2. Pull latest target branch and install dependencies.
3. Ensure local `.env` values are valid for test/security scripts.

## Mandatory Commands

Run in repository root:

```bash
npm run test:unit:security-framework
npm run security:delta:gate
```

In Claude Code, `/security-gate` runs both and reads the result.

Expected artifacts:

- `tmp/security/security-delta-report.json`
- `tmp/security/security-gate-result.json`
- `tmp/security/npm-audit-production.json`

## Gate Decision Rules

- Pass condition: `blocking=0` in `tmp/security/security-gate-result.json`.
- Block condition: any unresolved High/Critical finding, or no such file. A run that could not scan removes the
  earlier one, and prints why.
- Medium/Low findings: non-blocking, but each has an open issue, or is accepted in
  [`dependency-policy.md`](../../reference/security/dependency-policy.md).

If the scan could not run, nothing is known about the packages. Fix what the message names, or wait for npm's
registry, and run it again. An exception does not apply.

If blocked by a finding:

1. Remediate and re-run commands.
2. If temporary acceptance is required, follow `docs/reference/security/security-exceptions-policy.md`.

Either one is a change of its own, and goes through `dev` and `staging` first. The check then runs on the new commit.

## Where The Result Goes

In the text of the pull request, as one line with the commit it was run on:

```
Security check on 5622ff4b: passed. 0 critical, 0 high, 7 medium, 0 low.
```

Not in `docs/internal/audits/security/`. That folder is for [audits](./run-a-security-audit.md) only. A result written there
makes a newer commit, and that one has not been checked.

## PR Requirements For Release

- Its text has the result and the commit, as above.
- CI `security_delta` job must pass. It keeps the full report for 90 days, as the artifact `backend-security-delta`.
- Any open exception includes approver, rationale, and expiry.

## What GitHub Enforces

A pull request and three checks, and no review: [`branch-protection.md`](../../reference/branch-protection.md). `security_delta` is
not one of the three, but `Unit & Integration Tests` fails when it does.

## Quick Runbook

```bash
npm run test:unit:security-framework && npm run security:delta:gate
```

Then put the result in the pull request.
