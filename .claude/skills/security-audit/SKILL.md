---
name: security-audit
description: Run the dated quarterly security audit, from start to record. Use when the user says "security audit" or "quarterly audit". For the quick check before a release, use security-gate.
disable-model-invocation: true
---

# Security Audit

Drive one dated audit run, by `docs/how-to/security/run-a-security-audit.md`. Read that page first: it holds the
five steps. This skill adds only what is particular to Claude running them.

Take the controls from `docs/reference/security/security-audit-master-checklist.md` every time, and name them by
id. Never work from a list in this file, in a past run or from memory.

## Steps

1. **Start.** Report the last completed run, how long ago it was, and what it left open. Work in a fresh clone,
   with containers of your own on free ports. Never start the API or a script in a folder that holds the user's
   `.env`.

2. **Plan.** Show the user the commit, the scope, how the controls are split, and each outside tool with its
   version and that version's date. Ask whether to use reviewer subagents. Then stop until they agree.

3. **Assess.** A reviewer gets the code, its controls by id and the test steps, and not your opinion of them.
   Check each result yourself before it counts. Run every probe, and say which ones ran.

4. **Record.** Tell the user of a Critical or High as soon as it is confirmed. Decide for each finding whether it
   is private (`docs/reference/security/evidence-standard.md` § What is public), and when in doubt it is. Give the
   user a private one in the conversation, and never in a file git tracks. File an issue only for what they
   confirm.

5. **Close.** Set the index row, run the framework test, and search the diff and the pull request's text for
   anything private. Remove the containers you started.

## Never

- Test staging or production, or point a script at them.
- Fix a finding in the API during the run.
- Mark a control `Pass` because a tool reported nothing, before that tool has reported something it should.
