# Security Audit Workflow (Branch Model: dev -> staging -> main)

## Purpose

Define the standard step-by-step workflow for running and recording security audits in this repository.

This guide explains:

- why audits must be run and recorded on specific branches
- what to run in each phase
- where the result is recorded

## Core Principle

Security evidence must match the exact code that is promoted.

- `dev` evidence is for early detection.
- `staging` evidence is for release decision.
- `main` is only promoted after `staging` evidence and checks are green.

## Branch Responsibilities

1. `dev`

- Run security checks during feature development and PRs.
- Fix issues as early as possible.
- Do not use `dev` evidence alone for production release sign-off.

2. `staging`

- CI runs the release security delta checks on the release candidate.
- Record the result in the release pull request.
- Use this branch as final security sign-off input before promotion.

3. `main`

- Receive only reviewed and validated changes from `staging`.
- Keep merge evidence in PR history.

## Workflow A: Continuous Security Checks on `dev`

1. Sync your branch:

```bash
git fetch origin
git checkout dev
git pull origin dev
```

2. Use Node 24 and install dependencies:

```bash
nvm use          # reads .nvmrc
npm ci
```

3. Run security checks:

```bash
npm run test:unit:security-framework
npm run security:delta:gate
```

4. If failed:

- inspect `tmp/security/security-gate-result.json`
- inspect `tmp/security/security-delta-report.json`
- remediate and re-run until `blocking=0`

5. Open PR to target branch with the result in its description.

## Workflow B: Release Delta Sign-Off on `staging` (Mandatory)

Do this before opening the `staging -> main` PR.

1. Read the result of CI's run on `staging`'s newest commit, and put it in the PR:
   [release to `main`](../ci-cd/release-to-main.md#steps), steps 1 to 3. CI runs the same commands as Workflow A.

2. Pass criteria: `passed=true` and `blocking=0`.

3. If blocked:

- remediate high/critical findings first, through `dev` and `staging`
- read the result of the new run
- only use exception flow if required by `security-exceptions-policy.md`

To look into a finding by hand, run Workflow A's commands on `staging`. They need these values:

```bash
export NODE_ENV=test
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/lakira_ci
export DB_HOST=localhost
export DB_PORT=5432
export DB_USER=postgres
export DB_PASSWORD=postgres
export DB_NAME=lakira_ci
export JWT_SECRET=security-delta-local-placeholder
export REDIS_REQUIRED=false
export DISABLE_RATE_LIMITING=true
```

Nothing goes in `docs/internal/audits/security/`. That folder is for audits, and a result written there makes a newer commit
than the one that was checked.

## Quarterly Full Audit Workflow

Follow `docs/how-to/security/run-a-security-audit.md`. The run is recorded on a branch off `dev`, and tests the
code of `dev` as it stands when it starts.

## PR and Merge Requirements

For release-related PRs:

1. Put the security result in the text, with the commit it was run on.
2. Wait for the checks that [`branch-protection.md`](../../reference/branch-protection.md) lists for `main`. It asks for no
   review.

## Common Mistakes to Avoid

1. Running checks only on `dev` and using that as final release evidence.
2. Opening the release PR without the security result of the staging run.
3. Treating `npm ci` warning output as gate failure evidence.
4. Running `npm audit fix --force` without review and evidence.
5. Publishing sensitive details in portfolio-facing summary docs.

## Reference Documents

- `docs/reference/security/README.md`
- `docs/reference/security/security-audit-framework.md`
- `docs/reference/security/security-audit-master-checklist.md`
- `docs/reference/security/security-exceptions-policy.md`
- `docs/reference/security/ci-gate-policy.json`
- `docs/how-to/security/release-delta-sop.md`
- `docs/how-to/ci-cd/daily-pipeline-playbook.md`
