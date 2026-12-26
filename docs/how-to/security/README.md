# Security Guides Index

Start here if you are new to the Lakira security audit framework.

## Recommended Reading Order

1. Framework basics:

- `docs/how-to/security/security-framework-junior-guide.md`

2. The quarterly audit, and how to test each control:

- `docs/how-to/security/run-a-security-audit.md`
- `docs/how-to/security/test-the-security-controls.md`

3. Release process:

- `docs/how-to/security/release-delta-sop.md`

4. Branch-based execution workflow:

- `docs/how-to/security/audit-branch-model.md`

5. Deep references:

- `docs/reference/security/security-audit-framework.md`
- `docs/reference/security/security-audit-master-checklist.md`
- `docs/reference/security/risk-scoring-model.md`

## Quick Start

Before a release, and after any change to security scripts or dependencies (`/security-gate` in Claude Code):

```bash
npm run test:unit:security-framework
npm run security:delta:gate
```

Every quarter, a full audit (`/security-audit`): `docs/how-to/security/run-a-security-audit.md`.
