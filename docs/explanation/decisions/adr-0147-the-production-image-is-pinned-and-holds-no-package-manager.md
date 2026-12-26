# ADR-0147 — The production image starts from one exact release, and holds no package manager

- **Status:** Accepted
- **Date:** 2026-12-27
- **Related:** issue #510. Replaces decision 3 of [ADR-0046](./adr-0046-node-24-runtime.md), and widens decision 4 of
  [ADR-0145](./adr-0145-a-secret-reaches-one-step-and-an-action-is-pinned.md). The image check is
  [ADR-0055](./adr-0055-production-image-built-and-smoked-in-ci.md)'s
- **Origin:** finding `SEC-20261226-014` of the security audit of 2026-12-26 (Low). The owner approved the plan on
  2026-12-27

---

## Context

`Dockerfile` started from `node:24-alpine`. That tag moves with every release, so two builds of one commit could hold
different contents, and a scan of one said nothing certain about the next.

A scan of that image listed 41 flaws that have a fix: 28 in npm's own packages, 12 in Alpine's and 1 in the API's. The API
runs none of the package managers the base brings.

ADR-0046 kept the moving tag because nothing here refreshed a digest, so a pinned base would have stopped receiving fixes.
Since ADR-0145, Dependabot does that for the actions, and it can for the image.

## Decision

1. **Every stage starts from one exact Node release, by digest:** `node:<version>-alpine@sha256:…`. `dockerfile.test.ts`
   fails on a moving tag, on stages that differ, and on a major that is not the one of `.nvmrc`.
2. **Dependabot proposes the next release** once a week, for releases at least seven days old, and never a new major.
3. **The app's packages are installed in a stage of their own,** and the final stage copies them. It removes npm, npx,
   yarn and corepack.
4. **The final stage updates Alpine's packages.** A build that starts without a cache gets the latest ones. CI's does, and
   `npm run docker:build` passes `--no-cache`.
5. **The image check fails when a package manager is there.**

## Options considered

- **Pin the digest beside the moving tag,** `node:24-alpine@sha256:…`: Dependabot can skip an update in which only the
  digest changes, so the base could stand still unseen.
- **An image with no shell** (distroless): fewer packages still. It has no `dumb-init` and no shell for the checks to run
  in, and another publisher would provide Node.
- **Pin Alpine's packages too:** Alpine removes an old version from its index when a fix comes out, so the build would
  break at each one.
- **Leave npm in and accept its findings:** nothing here can use them, but a scan with 40 lines that do not matter hides
  the one that does.

## Consequences

- The same scan lists 1 flaw, `uuid`, which `dependency-policy.md` already covers. The image went from
  116 MB to 90 MB, compressed.
- **A Node security release no longer arrives by itself.** It waits for Dependabot's pull request, a week or more. A
  serious one is a change by hand: `docs/reference/security/dependency-policy.md` § The Production Image.
- Two builds of one commit can still differ in Alpine's packages.
- `npm` cannot be run inside a production container. A migration never ran there: CI runs it before a deploy (ADR-0090).
- Render builds staging from source, not from this file, so staging does not change.
- `Dockerfile.dev` keeps the moving tag. It runs only on a developer's computer.
