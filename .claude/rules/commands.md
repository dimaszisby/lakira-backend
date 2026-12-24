# Common Commands Reference

**Canonical list: [`docs/reference/commands.md`](../../docs/reference/commands.md).**

That file is the single source of truth. `__tests__/unit/commands-doc.test.ts` fails when a script
in `package.json` is missing from it, or when it or this file runs one that does not exist, so
update it in the same change as any script. Do not add a second copy of the list here; link
instead.

The handful worth memorising:

```bash
npm run dev                     # dev server, port 5000
npm run migrate:development     # apply migrations (note: :development, not :dev)
npm test                        # unit then integration — do not combine the projects
npm run lint && npm run typecheck && npm run format:check && npm run docs:openapi:check
```

Run those four before proposing a change is complete. They are part of the gate table in
`.claude/rules/workflow.md` § Gates are named, not asserted, and of what CI runs: it also builds,
runs both suites with coverage, and runs the security, contract, image smoke and fork smoke jobs.
