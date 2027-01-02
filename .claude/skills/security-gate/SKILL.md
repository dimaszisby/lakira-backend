---
name: security-gate
description: Run the quick security checks (framework tests, dependency delta, gate evaluation). Use when the user says "security gate", "security check", "pre-release security", or before a production release. For the quarterly audit, use security-audit.
disable-model-invocation: true
---

# Security Audit Pipeline

Run the security checks defined in `docs/how-to/security/release-delta-sop.md`.

## Steps

1. **Run security framework tests**:

   ```bash
   npm run test:unit:security-framework
   ```

   Report pass/fail.

2. **Run the security delta gate** (combined delta check + gate evaluation):

   ```bash
   npm run security:delta:gate
   ```

   This generates artifacts in `tmp/security/`:
   - `security-delta-report.json`
   - `security-gate-result.json`
   - `npm-audit-production.json`

3. **Parse gate results**:

   ```bash
   cat tmp/security/security-gate-result.json
   ```

   - **Pass**: `blocking=0` — no unresolved High/Critical findings
   - **Block**: any unresolved High/Critical findings. Each one names its advisories
   - **No such file**: the scan did not run, so nothing is known about the packages. Report the message
     step 2 printed, not a pass, and run it again

4. **Report findings**:

   ```
   Security Audit Results:
     PASS/FAIL Framework tests
     PASS/FAIL Security delta gate

   Gate decision: PASS / BLOCKED
   Blocking findings: [count]
   Non-blocking findings: [count]
   Accepted findings: [count, and the earliest end date]

   Details: [list any High/Critical findings with descriptions]
   ```

5. **If blocked**, advise:
   - Remediate findings and re-run
   - If a package has no fix yet, a High can be accepted for at most 90 days, in
     `docs/reference/security/accepted-findings.json`. Propose the entry to the owner, and add it only once they approve it
     (`docs/reference/security/security-exceptions-policy.md`). A Critical can't be accepted there

6. **For a release into `main`**, CI has already run both commands on `staging`'s commit. Read that result, and put it in the
   release pull request with its commit, as `docs/how-to/ci-cd/release-to-main.md` says. Write nothing in
   `docs/internal/audits/security/`: that folder is for audits.
