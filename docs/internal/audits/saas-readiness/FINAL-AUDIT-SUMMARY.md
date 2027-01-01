# SaaS Readiness — Final Audit Summary (Gone-Gold Closeout)

**Current verdict (dated run of 2026-12-28): GOLD.** ADR-001 passes, with category 1 at 83%. Every condition set
for GOLD is closed (C1 to C6, S1, S2 and X62), and no P0 or P1 is open. The fixes the last run was owed, G24
(#460), the part of N6 that delayed emails (#242) and G2 (#464), are confirmed closed, with twelve findings of the
security audit of 2026-12-26. Open P2 findings, named and not hidden: Y64 (#316), and two seen now and older than
the window, L20 (#549: some time zone names answer 500) and L45 (#550: a fork that removes the example domain ends
with a red unit suite). #236 and #237 are ungraded. Category 1 has no margin: one new P2 that defeats a
sign-in or session control lowers the verdict. See the paragraph dated 2026-12-28 (re-audit) below and
[`audit-2026-12-28.md`](./audit-2026-12-28.md). The paragraphs that follow are the history of the verdict, oldest
first after the updates below.

**2027-01-01 update (no new audit run):** a fix for Y64 is merged (#316, ADR-0161): the production gate compares the files of `main`
with what staging runs, so a release can pass it. `main` was started again from `staging` the same day (#254). No run has confirmed
either.

**2026-12-29 update (no new audit run):** a fix for L20 is merged (#549): the analytics routes take an older time zone
name, such as `Asia/Calcutta`, and ask the database for its current one. No run has confirmed it.

**2026-12-27 update (no new audit run):** a fix for G2 is merged (#464, ADR-0154): an organization may have several owners, so it
can be handed over. No run has confirmed it.

**2026-12-27 update (no new audit run):** a fix for the part of N6 that delayed emails is merged (#242, ADR-0153): bulk jobs
leave some of the worker's slots free. Fair sharing of bulk work between organizations is a known gap, kept on purpose
(`docs/reference/known-gaps.md`). No run has confirmed either.

**2026-12-24 update (no new audit run):** a fix for G24 is merged (#460, ADR-0128) and no run has confirmed
it. A fork now drops the example's tables with a migration of its own and deletes none. The verdict and the
grades stay as the run of 2026-12-23 left them.

**2026-12-23 update (no new audit run):** a fix for J2 is merged (#449, ADR-0124) and no run has
confirmed it. The scorecard's grades are defined, and OAuth is recorded as deferred and still Missing
([`decisions.md`](./decisions.md) § ADR-013, #448). What is left before GOLD can be restated is a dated
run that confirms the fix.

**Status:** **GOLD WITH CAVEATS** — the N1+N2+F1 downgrade is **lifted as of 2026-08-23**.
N1, N2, N3 and F1 all landed together (tenant-scoped cache keys per ADR-0035, production-unsafe
env refusal per ADR-0036, both now Accepted). Of the original C1–C6 caveats, **C1 and C3 are closed** (`8adf7b8` and `75cfdaa`);
**C5 and C6 are closed as of 2026-09-21** (`b28381a` — log-redaction coverage and a Sentry
`beforeSend`; C5's severity was overstated — see its note below the table); **C4 is closed as of
2026-09-23** (`78a05a1`, `3ce0c0e` — feature boundaries enforced in ESLint, the model-association
exception frozen, and HTTP status codes out of the domain layer — ADR-0044); **C2 is closed as of
2026-09-24 by decision** — the cause this audit cites is gone, and the residual is accepted rather
than coded around (see its note below the table and
[`saas-audit-closeout` D-01](../../initiatives/saas-audit-closeout/decisions.md)).

**2026-09-29 re-audit: GOLD WITH CAVEATS reconfirmed; clean GOLD not yet earned.** The dated run
[`audit-2026-09-29.md`](./audit-2026-09-29.md) passes the ADR-001 gate on Node 24 (zero P0), but it
finds the C1–C6 closures narrower than claimed: **C1 is open again at P1** (a fresh fork's
`npm test` fails, because `.env.test` keeps the upstream database credentials; reproduced), and
**C3 and C4 are open again at P2**. C2, C5 and C6 are confirmed closed. The table in § 4 carries the
current status. Next step: close C1, then another dated run.

**2026-10-03 re-audit: GOLD WITH CAVEATS reconfirmed again; C1 and C3 are closed, clean GOLD still
not earned.** The dated run [`audit-2026-10-03.md`](./audit-2026-10-03.md) passes the ADR-001 gate
on Node 24 (zero P0, no flake) and executes a fresh fork's printed steps end to end. It confirms C1
and C3 closed, with C2, C5 and C6. **C4 stays open at P2** on two routes the last fix did not cover.
It also records **two new P1 findings that block a clean GOLD**: S1, the response cache replays
error bodies with status 200, and S2, a fork's OpenAPI gate cannot pass. Next step: fix S1, S2 and
the C4 residual, then another dated run.

**2026-10-05 re-audit: GOLD WITH CAVEATS reconfirmed a third time; C4, S1 and S2 are closed, and C6
is open again.** The dated run [`audit-2026-10-05.md`](./audit-2026-10-05.md) passes the ADR-001
gate on Node 24 (zero P0, first run after a clean install) and confirms every blocker the last run
named, S1 and S2 against running code. Every fix was graded by a subagent and not by the session
that wrote it. It does not restate GOLD: **C6 is open again at P2**, because a database error is
logged with the values bound to its statement, and a double-submitted registration writes the
email address and the password hash to the log (finding T1). Next step: fix T1, then another dated
run.

**2026-10-05, second run: GOLD WITH CAVEATS reconfirmed a fourth time; T1 and T2 are closed, and
the graders kept C6 and C2 open.** The dated run [`audit-2026-10-05-b.md`](./audit-2026-10-05-b.md)
passes the ADR-001 gate on Node 24 and reproduces both fixes: a duplicate registration no longer
writes an address or a hash to the log, and a fork's spec describes the fork. Every caveat was put
to a subagent this time. **C6 stays open at P3**: an error nested in log metadata still leaks
through two routes nothing reaches today (U1). **C2 was graded open at P2** on a fork deployed
without `APP_NAME` (U2), a case the owner accepted by decision on 2026-09-24. Next step: fix U1,
and the owner's word on C2, then another dated run.

**2026-10-10 re-audit: GOLD WITH CAVEATS reconfirmed a fifth time; C2 is closed, and the graders
kept four caveats open.** The dated run [`audit-2026-10-10.md`](./audit-2026-10-10.md) passes the
ADR-001 gate on Node 24 and reproduces all three fixes since the last run: an error nested in log
metadata is reduced in every shape tried (U1), a fork's production image started with no
`APP_NAME` names itself after its own package (U2), and no cache key or rejected request text
reaches a log line. **C2 is confirmed closed.** **C6 stays open at P2** on two routes nobody had
named: a rejected connection URL is printed at startup with its password (V1), and `DB_LOGGING`
writes SQL with its values at `debug` (V2). **C5 is open again at P2**: the Sentry scrubber leaves
the URL, the user, breadcrumbs and exception values (V3, which is T7). **C4 and C3 are open again
at P3**, on a lint rule that misses one import spelling (V4) and on a 429 documented for 7 of 47
operations (V5). Each ground was reproduced. No code regressed; two graders read old caveats by
their purpose. Next step: the owner's call on how wide C5 and C6 are meant to be, then V1 to V5,
then another dated run.

**2026-10-12 re-audit: GOLD WITH CAVEATS reconfirmed a sixth time; C6, C4 and C3 are closed, and
one caveat is left.** [`audit-2026-10-12.md`](./audit-2026-10-12.md) passes the ADR-001 gate on
Node 24 and is the first run graded under ADR-012, which names the routes each caveat closes on.
**C6 is confirmed closed** (V1, V2): a rejected connection URL is no longer printed, and
`DB_LOGGING` is refused in production. **C4 is confirmed closed** (V4): the lint rule rejects every
spelling of the `AppError` import in both domain layers. **C3 is confirmed closed** (V5): the spec
documents a 429 on 47 of 47 operations. Each was graded closed by an independent grader and
reproduced. **C5 stays open at P2**: the scrubber cleans every field V3 named, but with tracing on
a transaction still carries the request's peer address (W1). Reproduced. S9 is confirmed closed;
S10's Compose half is, and its script half stays open on a new finding (W3). Three P2 findings are
open and none is a P0 or a P1. Next step: W1, then another dated run, which can restate GOLD.

**2026-10-20 re-audit: GOLD WITH CAVEATS reconfirmed a seventh time; every caveat is closed, and
two new P1 findings block a clean GOLD.** [`audit-2026-10-20.md`](./audit-2026-10-20.md) passes the
ADR-001 gate on Node 24 and grades a window of 38 PRs with four independent graders. **C5 is
confirmed closed** (V3, W1): with tracing at 1.0, the built server sent a local Sentry listener six
span envelopes and an error event holding no address, token, cookie, email address or query string.
C1 to C4, C6, S1 and S2 are confirmed closed again, each graded and reproduced. The queue grader
found two P1 findings, both reproduced: concurrent email jobs stall to the 60 s pool acquire
timeout (X62), and the worker's consumer cancel does nothing, so a stopping worker keeps taking
messages (X60). Under the run's verdict rule (kit D-03), a P1 that cannot be refuted blocks a
restated GOLD. Six P2 findings are open beside them (X1, X20, X40, X41, X61, X63). Next step: X60
and X62, then another dated run, which can restate GOLD.

**2026-10-25 update (no new audit run): the findings that run left open are fixed, and none is
confirmed yet.** The Closed table of the backend debt register
([`register.md`](../../initiatives/backend-debt-register/register.md)) records X60 and X62 fixed in
#198 (`4bfaf4e`), X1 in #199 (`5818042`), X61 in #200 (`230aada`), X40 and X41 in #201
(`66eaf20`), X20 in #202 (`5a3addb`) and X63 in #203 (`2c1c098`), each marked "Not yet; a run is
owed". GOLD is not restated until a dated run confirms them. The paragraph above is left as that
run wrote it.

**2026-11-14 re-audit: NOT FORK-READY; the fixes of 2026-10-20 are confirmed, and two new
account-security findings take category 1 below the gate.** [`audit-2026-11-14.md`](./audit-2026-11-14.md)
grades a window of 51 commits (#198 to #298) with four graders, from a session that wrote none of
it (issue #299). **X60 is confirmed closed**: after SIGTERM the broker listed no consumer within
1.1 s and nothing new was delivered. **All six P2 findings of 2026-10-20 are confirmed closed**,
each reproduced: X1, X20, X40, X41, X61, X63. C1 to C6, S1 and S2 are confirmed closed again, C1
by a fork run through every printed step. **X62 is narrowed, not closed**: no job waits on a second
connection any more, but an email is still sent inside the job's transaction, so with a slow sender
and a small pool jobs fail into retry at the 60 s acquire timeout (reproduced; graded P3, down from
P1). **ADR-001 fails on criterion 3**: the security grader's fresh pass found that a password reset
or change revokes no session (Y6) and that the email changes on a bearer token alone and stays
verified (Y7), both P2 and both reproduced, which takes category 1 to 67%. Asked how D-01 read
that case, the owner chose ADR-001 as written: **NOT FORK-READY** (kit D-08). Eight new P2
findings are open in all: Y6, Y7, Y11, Y20, Y22, Y61, Y62, Y64. Next step: Y6, Y7 and X62, then
another dated run.

**2026-11-29 re-audit: GOLD WITH CAVEATS; Y6 and Y7 are confirmed closed, and ADR-001 passes
again.** [`audit-2026-11-29.md`](./audit-2026-11-29.md) grades a window of 15 commits (#300 to
#366) with four graders on Opus, from a session that wrote none of it (issue #363). **Y6 and Y7 are
confirmed closed**, each graded and reproduced: a refresh cookie issued before a password change or
reset answers 401 after it, and the email and the password change only through routes that ask for
the current password, a new address confirmed from its own inbox. Category 1 is back at 83%.
**Y20, Y61, #351 and #364 are confirmed closed**; Y11 and Y62 narrowed to P3; Y22 narrowed and
still P2. C1 to C6, S1 and S2 hold closed on their routes, and X60 holds. **X62 is narrowed again,
not closed**: the worker runs no more jobs than its pool, and four runs on a pool as small as one
put no job into retry; but an email the API process sends itself holds a pooled connection for the
send, and twenty invites at once on a pool of two answered four to six 500s at the acquire timeout
(reproduced, P3). Two first test runs failed on causes in the audit's own environment; the owner
judged criterion 2 on the reruns and CI (kit D-04, D-07). New P2 findings: Z22 (CI's contract job
never fuzzes) and Z40 (names unique per user, not per organization); Y63, Y65 and Y67 regraded P2.
Next step: X62, then another dated run.

**2026-12-04 re-audit: GOLD WITH CAVEATS; X62 narrowed to the worker, Z40 and Z22 confirmed
closed.** [`audit-2026-12-04.md`](./audit-2026-12-04.md) grades a window of 5 commits (#368 to
#383) with four graders on Opus at high effort, from a session that wrote none of it (issue #384).
**The API process no longer holds a connection for a send**: twenty invites at once on a pool of
two, with a 9 s sender, answered twenty 201s with the queue off and with the broker stopped, and a
profile read timed alongside took at most 76 ms. **X62 is not closed**: a worker job still sends
while holding the user's rows, and a password change for that user waited 8.9 s behind a 9 s send
(reproduced, P3). **Z40 and Z22 are confirmed closed**; Y22's rest narrowed to P3. C1 to C6, S1 and
S2 hold closed on their routes, and X60 holds. The Linux container's first `npm test` lost two Jest
workers to its memory limit (#372); the owner judged criterion 2 on the reruns, the host and CI
(kit D-07). New or raised P2 findings: Q1 (the login lockout can be raced), Z1 (a login during a
password change keeps its session) and Q40 (a long category name answers 500), each reproduced.
Next step: X62's worker half, then another dated run.

**2026-12-16 re-audit: GOLD WITH CAVEATS; Q1 and Z1 confirmed closed, X62 narrowed to the
worker's slots.** [`audit-2026-12-16.md`](./audit-2026-12-16.md) grades a window of 16 commits
(#385 to #414) with four graders on Opus at high effort and a fifth for four owed ids, from a
session that wrote none of it (issue #418). **No job or request holds a connection or the user's
rows for a send**: the last run's lock case now answers a password change in 336 ms at most behind
a 9 s send, where it took 8.9 s, and the email is still sent. **X62 is not closed**: a job keeps
its worker slot through its send, so with two 9 s sends a job that sends nothing waited 9.1 s
(reproduced, P3, K60). **Q1 and Z1 are confirmed closed**; Q40 stays open-progressed at P3 (its
500 is gone, its writes still skip the entity); #415's deadlock reproduced (P3). C1 to C6, S1 and
S2 hold closed on their routes, and X60 holds. The six commands passed on their first run on the
host, in Linux and in CI. New P2 findings: K3 (switch-org turns an access token into a 30-day
session) and K61 (a Redis outage fails every limited route whatever `REDIS_REQUIRED` says), both
reproduced. Next step: X62's slots (K60), then another dated run.

**2026-12-19 re-audit: GOLD. X62, K3 and K61 confirmed closed.**
[`audit-2026-12-19.md`](./audit-2026-12-19.md) grades a window of 4 commits (#419 to #429) with four
graders on Opus at high effort, from a session that wrote none of it (issue #431), under a rule the
owner approved before any evidence. **X62 is closed**: a job frees its worker slot before it sends, so
with two or twelve 9 s sends in flight a job that sends nothing started in 70 ms at most, where it took
9.1 s. **K3 is closed**: an organization switch needs the session's own refresh cookie. **K61 is
closed**: with Redis down the limiters still count, and no login answered a 5xx. C1 to C6, S1 and S2
hold closed on their routes, and X60, Q1 and Z1 hold. The six commands passed on their first run on the
host and in Linux, and CI is green. New P2 findings, all reproduced: J60 (a Redis that hangs stalls
cached reads and most writes), J61 (metric creates then take the connection pool), J62 (a Redis that
refuses writes turns good requests into 500s) and J2 (session handling; details withheld, drafted as a
private advisory). #430 is graded P2 and reproduced. Next step: the open P2 findings; another dated run
when a window needs confirming.

**2026-12-22 re-audit: NOT FORK-READY. The Redis fixes confirmed; category 1 at 75% on J2.**
[`audit-2026-12-22.md`](./audit-2026-12-22.md) grades a window of 4 commits (#432 to #441) with four
graders on Opus at high effort, from a session that wrote none of it (issue #442), under a rule the
owner approved before any evidence. **J60 to J64 and #430 are confirmed closed**, each to a numeric bar
in three trials beside a control: with Redis paused, reads answer in 1.0 to 1.5 s, ten creates hold no
connection in a transaction, a Redis that refuses writes costs no 500, both processes stop with exit 0
in about 0.5 s, and after a 120 s outage the same process counts in Redis again 5 s after Redis
returns. #375's items are closed but X46's rest (P3), and Q40's entity half closes on the owner's
reading of ADR-0110. C1 to C6, S1, S2 and X62 hold closed, and X60, Q1, Z1 and K3 hold. The six
commands passed on their first run on the host and in Linux, and CI is green. **ADR-001 fails on
criterion 3**: the security grader, asked for the standard behind its grades, marks an item Partial
when an open P0 to P2 finding defeats a control it names, so J2 (P2) makes one
item Partial, and category 1 is 75% with OAuth missing. The last run graded the same item Pass with J2
open; the checklist defines neither grade, and the owner chose to apply the rule as written. Next step:
J2, through its private advisory, then a dated run to confirm it; and the owner's definitions for the
scorecard, before that run.

**2026-12-23 re-audit: GOLD. J2 confirmed closed, and ADR-001 passes again.**
[`audit-2026-12-23.md`](./audit-2026-12-23.md) grades a window of 6 commits (#443 to #459) with four
graders on Opus at high effort, from a session that wrote none of it (issue #456), under a rule the owner
approved before any evidence and the first to use ADR-013's grades. **J2 (P2) and J1 (P3) are confirmed
closed**, graded and reproduced; their details stay in their advisories. **#376's items are closed** (Z60,
Z61, Z62 and the rests of Y62 and #252), and B-85's rest is accepted. C1 to C6, S1, S2 and X62 hold closed,
C1 by a fork run through every printed step; X60, Q1, Z1, K3, J60 to J64 and #430 hold. The six commands
passed on their first run on the host and in Linux, and CI is green. Category 1 is 83% and category 11 is
92%. **The verdict rests on ADR-013 in category 11**: under the grades the last run gave its P3 findings it
would be 75%, because of G24, the one new P2 (#460): the migrations a fork is told to remove are altered by
later ones, so an empty database stops. Two P3 regressions came in with the window, G20 and G60. Next step:
G24; the owner's decisions on Y64 (#316) and #417; another dated run when a fix needs confirming, or before
the base is recommended at a later commit.

**2026-12-28 re-audit: GOLD. The window's fixes are confirmed closed.**
[`audit-2026-12-28.md`](./audit-2026-12-28.md) grades a window of 52 commits and 693 files (#465 to #547) with five
graders on Opus, the two security ones at xhigh effort where the last run's one was at high, from a session that
wrote none of it (issue #548), under a rule the owner approved before any evidence. **G24 (P2), the fixed part of N6
and G2 are confirmed closed**, graded and reproduced against the same script on `217c5c8`. **Twelve of the fourteen
findings of the security audit of 2026-12-26 are confirmed closed, two of them by reading alone**; -007 and -012 are
settings that wait on the owner (#508). J1, J2 and K3 hold. C1 to C6, S1, S2 and X62 hold closed, C1 by a fork run
through every printed step. N7 (#241) is a P3 now: traces, metrics, a dashboard and alerts exist, and a waiting
queue is in none of them. The new findings are two P2s, L20 (#549) and L45 (#550), both older than the window, and
P3s in #549, #550, #552 and #551; three private P3s are in advisories. Next step: L20 and L45; the owner's decision on
Y64 (#316); another dated run when a fix needs confirming, or before the base is recommended at a later commit.

The table at the top records the closures as they stood on 2026-09-24, when all six
were believed closed.

Historical context follows.
The 2026-06-05 re-audit confirmed the 05-24 baseline holds (zero source code drift between
audits) but surfaced two **NEW P0** (cache-layer cross-tenant scoping) and one **NEW HIGH**
(`DISABLE_RATE_LIMITING` has no production guard) findings that all three prior audits missed.
The repo is **not safely shippable** as a SaaS base until N1+N2+F1 land (cumulative ≤2h);
the original C1–C6 caveats remain open-unchanged.
**As of:** 2026-12-28 · **Branch:** `docs/548-saas-reaudit-2026-12-28` @ `ecc1c73b`
**Authoritative audit:** [`audit-2026-12-28.md`](./audit-2026-12-28.md) (a grade for every
condition, fork dry-run, live reproductions and full 65-item re-grade, on Node 24).
Prior authoritative audits: [`audit-2026-12-23.md`](./audit-2026-12-23.md),
[`audit-2026-12-22.md`](./audit-2026-12-22.md),
[`audit-2026-12-19.md`](./audit-2026-12-19.md),
[`audit-2026-12-16.md`](./audit-2026-12-16.md),
[`audit-2026-12-04.md`](./audit-2026-12-04.md),
[`audit-2026-11-29.md`](./audit-2026-11-29.md),
[`audit-2026-11-14.md`](./audit-2026-11-14.md),
[`audit-2026-10-20.md`](./audit-2026-10-20.md),
[`audit-2026-10-12.md`](./audit-2026-10-12.md), [`audit-2026-10-10.md`](./audit-2026-10-10.md),
[`audit-2026-10-05-b.md`](./audit-2026-10-05-b.md),
[`audit-2026-10-05.md`](./audit-2026-10-05.md),
[`audit-2026-10-03.md`](./audit-2026-10-03.md),
[`audit-2026-09-29.md`](./audit-2026-09-29.md),
[`audit-2026-06-05.md`](./audit-2026-06-05.md).
This file is the human-readable capstone that ties the whole SaaS-readiness initiative
together; the dated audits are the evidence of record.

> **What this document is.** A single-page closeout for the SaaS-base readiness initiative:
> where we started, what was fixed across the eight phases, the result of the final
> independent audit, the open caveats and their fix scope, and the lineage of audit runs.
> For per-gap evidence (file:line), read the dated audit files. For the binary gate, see
> ADR-001 in [`decisions.md`](./decisions.md). For the roadmap, see
> [`iteration-plan.md`](./iteration-plan.md).

---

## 1. Executive summary

The Lakira backend began as a personal-app codebase and was hardened into a forkable SaaS
base across eight planned phases. The original baseline audit (2026-05-01) found **7 P0,
17 P1, 11 P2** gaps. Phases 0–7 closed **all 7 P0s and 15 of 17 P1s**; two post-phase
follow-ups (P1-4.2 analytics env-reads, P2-4.5 multi-origin CORS) closed the last items
blocking the strict fork-ready gate. Phase 8 (subscription/billing) is deferred by design.

An independent, skeptical "gone-gold" review on 2026-05-24 re-ran all six empirical gates
(green), pressure-tested the security- and multi-tenancy-critical Pass-graded claims by reading code
(they hold up), ran the architectural drift sweep, and performed a **live forkability
dry-run**. Result: the repo **passes the strict ADR-001 fork-ready gate** and has no P0
blockers, but carries six industry-standard quality gaps that an outside reviewer would fix
before recommending it as a base. Verdict: **GOLD WITH CAVEATS.**

---

## 2. The final audit run (2026-05-24, independent)

### Empirical gates — all six green (re-run, real exit codes)

| Gate                            | Exit | Notes                                                                                                                 |
| ------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`             | `0`  | Clean                                                                                                                 |
| `npm run lint`                  | `0`  | Clean                                                                                                                 |
| `npm run format:check`          | `0`  | Prettier-clean                                                                                                        |
| `npm test`                      | `0`  | unit **84 suites / 497 tests**; integration **24 pass + 2 Redis-flagged skips (5 tests), 0 fail**; `migrate:test` `0` |
| `npm run security:delta:check`  | `0`  | **8 medium, 0 high/critical**                                                                                         |
| `npm run docs:openapi:generate` | `0`  | Regenerated spec byte-identical to committed (in sync)                                                                |

> **Re-audit integrity note:** run `npm test` exactly as the project defines it
> (`test:unit` then `test:integration`). A naïve combined `jest --selectProjects unit
integration` under `SKIP_DB_LIFECYCLE=true` _appears_ to fail (8 errors) — an artifact of
> running integration without its DB lifecycle, not a real failure. Also never let a shell
> pipeline ending in `tail`/`echo` mask jest's exit code. Gates were verified on host
> **Node 22**; CI/Docker use the mandated **Node 20** — re-confirm there.

### Strict ADR-001 fork-ready gate → **PASS**

| Criterion                              | Result                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------- |
| (1) Zero P0 gaps                       | Yes (all 7 closed)                                                     |
| (2) All six gates green                | Yes                                                                    |
| (3) Cat 1/4/6/7/8/11 ≥ 80% (pass)      | Yes — Cat 4 = **87.5%** after P1-4.2 + P2-4.5 closed; all others ≥ 80% |
| (4) `LICENSE` + `.env.example` present | Yes                                                                    |

> ADR-007 framed the pass as "closing P2-4.5 flips the gate." That is arithmetically
> incomplete: Cat 4 was 5 pass/3 partial (62.5%); CORS alone → 6/8 = 75% (still < 80%). The gate only
> clears because **P1-4.2 also closed** (commit `302a335`). Both were required; both landed.

### What the audit verified solid (by reading code, not trusting prose)

- **Multi-tenant row isolation at the repository layer** — every domain read scopes by
  `organizationId` in the WHERE clause, not just middleware.
- **Refresh-token rotation** — single-use, row-locked in a transaction, with **family
  revocation on reuse** (draft-ietf-oauth-security-topics compliant).
- **Email / password-reset tokens** — 256-bit `randomBytes`, SHA-256-hashed at rest,
  single-use, time-boxed (24h / 15min).
- **JWT** — `jsonwebtoken@9.0.3` rejects `alg:none` by default; HS256 throughout.
- **Request-ID correlation** — AsyncLocalStorage propagates across awaits; injected into every
  log line.
- **Production runtime** — multi-stage Dockerfile (`npm ci --omit=dev`, non-root `USER node`,
  `dumb-init`); `deploy_production` gated on `main` + GitHub environment protection.
- **Migrations** — safe ordering (add-nullable → backfill → NOT NULL → index); no destructive
  step without a backfill path.

---

## 3. What was fixed (remediation journey, Phases 0–7)

**Baseline → now:** 7 P0 / 17 P1 / 11 P2 (2026-05-01) → **0 P0 / 2 P1-by-design-deferred /
P2 follow-ups** (2026-05-24).

| Phase                  | Closed                                     | Outcome                                                                                                                    |
| ---------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 0 — Cheap-P0 sweep     | P0-4.1, P0-6.1, P0-6.2, P0-11.1            | `trust proxy` + HTTPS readiness, `.env.example`, root `README.md`, `LICENSE`                                               |
| 1 — JWT lifecycle      | P0-1.1, P1-10.3                            | Refresh-token family + rotation; `TokenProvider.verify()` port (no `jwt.verify` in middleware)                             |
| 2 — Observability      | P0-5.1, P1-5.2, P1-5.3, P1-4.3             | Request-ID ALS, Sentry hook (5xx), `/ready` probe, Winston redaction filter                                                |
| 3 — Email verification | P1-1.2                                     | End-to-end verify + resend, gated by `requireVerifiedEmail`                                                                |
| 4 — Multi-tenancy      | P0-3.1, P0-9.1, P1-1.3                     | `Organization` + `Membership` + `organizationId` on all domain tables; RBAC via org roles                                  |
| 5 — Drift cleanup      | P1-10.1, P1-10.2, P2-10.4, P2-10.5         | Canonical DDD layout + architecture test (see caveat **C4**)                                                               |
| 6 — Forkability        | P1-11.2, P1-11.3, P1-11.4, P2-11.5 partial | `CONTRIBUTING.md`, `bootstrap-fork.sh`, `APP_NAME` centralization (see caveats **C1/C2**); CachePort consolidation partial |
| 7 — Production runtime | P1-8.3, P1-8.4, P1-4.4, P1-7.1             | Multi-stage Dockerfile, `deploy_production`, login lockout, e2e Jest project                                               |
| post-7                 | P1-4.2 (`302a335`), P2-4.5 (`a4c4a86`)     | Analytics env-reads routed through `envManager`; CORS comma-separated allowlist (ADR-007)                                  |
| 8 — Subscription       | P1-9.2                                     | Deferred by design (post-multi-tenancy)                                                                                    |

---

## 4. Open caveats (the "gone-gold" punch list)

Each is scoped to ≤1 day. None blocks the ADR-001 gate or represents an exploitable P0.
**Recommended order:** C1 and C3 first (a forker / API consumer hits these first), then the
fast hardening wins C2/C5/C6, then C4.

| ID     | Caveat                                                                                                                                                                                                                                                                                      | Sev | Scope | Status                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ----- | ----------------------------------- |
| **C1** | **Fork flow doesn't work as printed** — `bootstrap-fork.sh` rotates `JWT_SECRET` / sets `APP_NAME` only in `.env.development` (gitignored, absent on fresh clone → silent no-op); its printed step 4 `npm test` fails out-of-box (84 suites) without `.env.test`, which is never mentioned. | P1  | ≤1d   | Fixed (#122) — confirmed            |
| **C2** | **Lakira branding leaks into the forked runtime** — `src/config/app-name.ts:4` defaults to `"lakira-backend"`; because C1's `APP_NAME` write misses, a fresh fork brands logs/OpenAPI/queues/emails as "lakira-backend".                                                                    | P2  | ≤1h   | Fixed (#144) — confirmed 2026-10-10 |
| **C3** | **Error envelope inconsistent + undocumented** — `error.ts` hand-rolls 3 shapes (incl. an undocumented `"fail"` status), bypassing `errorResponse()`, violating `api-design.md`; OpenAPI documents no 4xx/5xx schema (only 429).                                                            | P1  | ≤1d   | Fixed (#154) — confirmed 2026-10-12 |
| **C4** | **Architecture test too weak** — enforces only 3 narrow checks, no negative cases; real app→infra ORM writes, `AppError` in domain entities, and cross-feature deep imports pass green.                                                                                                     | P1  | ≤1d   | Fixed (#153) — confirmed 2026-10-12 |
| **C5** | **Sentry has no PII scrubbing** — `Sentry.init()` lacks a `beforeSend` to strip `authorization`/`cookie`/body secrets before egress.                                                                                                                                                        | P2  | ≤1h   | **Open (P2), 2026-10-12** — note    |
| **C6** | **Log-redaction suffix-anchored** — `SENSITIVE_KEY_PATTERN` misses `authorization`, `cookie`, `bearer`, `passwordHash` (latent: nothing logs them today).                                                                                                                                   | P2  | ≤1h   | Fixed (#151) — confirmed 2026-10-12 |

**C2 — note (2026-09-17).** This row's stated cause is _"because C1's `APP_NAME` write misses"_,
and that is no longer true: `bootstrap-fork.sh:183-191` now writes `APP_NAME` into `.env`, which the
same script creates from `.env.example` when absent. A fork that runs the documented script is
branded correctly. What remains is that `src/config/app-name.ts:4` still defaults to
`"lakira-backend"`, so a fork that _skips_ the script inherits the template's name. Whether that
counts as a leak or as the script simply being the documented fork path is a judgement call, which is
why this is marked partly rather than closed — closing it is a decision, not a code change.

**C2 — closed by decision (2026-09-24).** The residual is accepted: `bootstrap-fork.sh` is the
documented fork path, and it brands the runtime correctly. The obvious code guard — refusing a
missing `APP_NAME` when `NODE_ENV=production` — was checked and rejected because it does not close the
residual. `.env.example:10` ships `APP_NAME=lakira-backend` and `loadEnv.ts` loads `.env` in every
environment, so a fork that skips the script but copies `.env.example` passes that check with the
template's name. Refusing the literal name would stop the template's own production from booting.
Full reasoning and the rejected options:
[`saas-audit-closeout` D-01](../../initiatives/saas-audit-closeout/decisions.md). The
`app-name.ts:4` default is unchanged, so a later audit that disagrees can reopen this deliberately.

**C5 — note (2026-09-21).** This row's severity is **overstated**, and two sessions have now spent
effort re-deriving that. `Sentry.init()` did lack a `beforeSend`, but the installed `@sentry/node`
is **10.69.0**, where `sendDefaultPii` defaults to `false` — so the SDK never attached the headers,
cookies or request bodies this row describes. The genuine residue was narrower: data the
application passes **explicitly** (`captureException` context, `extra`, properties riding on an
error object), which no SDK default covers. That is what
`scrubSentryEvent` (`src/utils/sentry-scrub.ts`) now closes. Recorded rather than silently
rewritten, so the row stands as what was believed on 2026-06-05.

**C1, C3, C4 — reopened (2026-09-29).** The dated run [`audit-2026-09-29.md`](./audit-2026-09-29.md)
§ 4.1 found each closure narrower than its claim. **C1:** `bootstrap-fork.sh` renames the database
credentials in `.env` but not `.env.test`, so a fresh fork's `npm test` fails at integration
(reproduced); the printed steps also omit `db:migrate:test` and RabbitMQ.
[Todo](../../todos/2026-09-29-todo-fork-test-credentials.md). **C3:** unknown routes return an HTML
404, oversized or badly-encoded bodies return a masked 500, and limiters answer outside the envelope
(reproduced). [Todo](../../todos/2026-09-29-todo-error-envelope-residuals.md). **C4:**
audience-prefixed deep imports pass the boundary rule, and ADR-0044's negative cases were never
persisted (reproduced with ESLint).
[Todo](../../todos/2026-09-22-todo-feature-boundary-rule-scope.md). Grading reasons:
[`saas-gold-reaudit` D-03, D-05](../../initiatives/saas-gold-reaudit/decisions.md).

**C1 — fix landed, not yet re-audited (2026-09-29).** The
[`fork-test-credentials`](../../initiatives/fork-test-credentials/README.md) kit renames the test
chain at bootstrap, derives database identifiers from an underscore slug, and adds a `Fork Smoke`
workflow that bootstraps and runs `npm test` on every push
([ADR-0051](../../../explanation/decisions/adr-0051-fork-proven-in-ci.md)). The row above stays
"Reopened" until a dated run confirms it (ADR-002).

**C4 — fix landed, not yet re-audited (2026-09-29).** The
[`feature-boundary-audience-paths`](../../initiatives/feature-boundary-audience-paths/README.md) kit
makes every boundary pattern check both import spellings, moves `MetricAccessPort` to its consumers
(ADR-0023, now Accepted), persists ADR-0044's negative cases as a lint test, and catches relative
cross-feature imports in `architecture.test.ts`. The row above stays "Reopened" until a dated run
confirms it (ADR-002).

**C3 — fix landed, not yet re-audited (2026-10-03).** The
[`error-envelope-residuals`](../../initiatives/error-envelope-residuals/README.md) kit closed the
three residuals in two parts. #124 (`7ea5ec6`) gave unknown routes a JSON 404 and mapped
body-parser's client errors to their own 4xx. The second part moves all nine rate limiters onto the
envelope through one shared handler, with the spec updated and lakira-frontend's agreement recorded
([ADR-0057](../../../explanation/decisions/adr-0057-rate-limiters-answer-through-the-error-envelope.md)).
The readiness probe's 503 body is named there as the one exception. The row above stays "Reopened"
until a dated run confirms it (ADR-002).

**C1, C3 — confirmed closed; C4 — still open (2026-10-03).** The dated run
[`audit-2026-10-03.md`](./audit-2026-10-03.md) § 4.1 re-tested each. **C1:** the five printed steps
were executed on a fresh fork against services carrying the fork's own settings, and `npm test`
passed (its § 5). **C3:** every error path answers through the envelope, rate limits included;
graded by an independent pass, with the readiness probe's 503 as the one named exception
(ADR-0057). **C4:** what was reopened on 2026-09-29 is fixed, but cross-feature imports through
`src/types/` and application code importing infrastructure still pass green.
[Todo](../../todos/2026-10-03-todo-boundary-rule-types-and-application-infra.md). Grading reasons:
[`saas-reaudit-2026-10-03` D-03, D-04, D-06](../../initiatives/saas-reaudit-2026-10-03/decisions.md).

**Two P1 findings outside C1–C6 also block a clean GOLD (2026-10-03).** S1: the response cache
stores error bodies and replays them with status 200.
[Todo](../../todos/2026-10-03-todo-cache-replays-error-responses.md). S2: a fork's
`npm run docs:openapi:check` exits 128.
[Todo](../../todos/2026-10-03-todo-fork-openapi-gate-and-bootstrap-order.md). ADR-008 names only
C1–C6; why these count is recorded in
[`saas-reaudit-2026-10-03` D-05](../../initiatives/saas-reaudit-2026-10-03/decisions.md).

**S1 — fix landed, not yet re-audited (2026-10-04).** The response cache now stores a response
only when its status is 200, so an error body is never stored or replayed
([`saas-reaudit-2026-10-03` D-07](../../initiatives/saas-reaudit-2026-10-03/decisions.md)). S1 stays
open until a dated run confirms it (ADR-002). Merged in #133 (`50258e4`).

**S2, S3, S4 — fix landed, not yet re-audited (2026-10-04).** The
[`fork-openapi-gate`](../../initiatives/fork-openapi-gate/README.md) kit makes the spec's filename
follow the package name from one module, so bootstrap renames the file with the package; renames an
existing `.env`; and lets a second run create missing env files. `Fork Smoke` now runs lint,
typecheck and the OpenAPI gate on the bootstrapped tree. They stay open until a dated run confirms
them (ADR-002). Merged in #134 (`0ce4511`); `Fork Smoke` passed with the new steps on that PR.

**C4 — residual fix landed, not yet re-audited (2026-10-04).** The
[`boundary-rule-residuals`](../../initiatives/boundary-rule-residuals/README.md) kit closes the two
routes the 2026-10-03 run kept C4 open on. Metric's two type files moved out of `src/types/` into
the metric feature, and shared code may no longer import a feature. The domain and application
layers may no longer import infrastructure or a driver package, and the four use cases that did now
own their input and message types
([ADR-0058](../../../explanation/decisions/adr-0058-inner-layers-and-shared-code-import-rules.md)).
The C4 row above stays "Open" until a dated run confirms it (ADR-002). With S1 and S2, every item
that run named as blocking the GOLD restatement now has a fix merged or in review. **Next: the dated
run.**

**2026-10-05 — the dated run.** [`audit-2026-10-05.md`](./audit-2026-10-05.md) confirms all of the
above. S1: one unknown id answered 404 three times on a live server. S2, S3 and S4: reproduced
closed on fresh forks, `docs:openapi:check` exit 0. C4: no route around the rule, by grep and by
lint. S7 and S8 are confirmed as well. Each was graded by a subagent, not by the session that wrote
the fix ([`saas-reaudit-2026-10-05` D-01](../../initiatives/saas-reaudit-2026-10-05/decisions.md)).

**C6 — open again at P2 (2026-10-05).** The pattern covers the four terms this row names. But
`src/shared/middleware/error.ts` passes a database error to the logger as metadata, and its `sql`,
`parameters`, `fields` and `errors` keys match no term. Twelve concurrent registrations with one
email logged the address and the bcrypt hash of the submitted password eleven times. C6 called its
gap latent, with nothing logging the keys it missed; this is logged today. Finding T1;
[todo](../../todos/2026-10-05-todo-error-log-may-carry-personal-data.md); grading reason in
[`saas-reaudit-2026-10-05` D-03](../../initiatives/saas-reaudit-2026-10-05/decisions.md). C2's
residual has also grown, without changing its grade: a fork's spec names the upstream cookie
(T2, [D-04](../../initiatives/saas-reaudit-2026-10-05/decisions.md)).

**C6 — fix landed, not yet re-audited (2026-10-05).** The logger now reduces every error it is
given to an allowlist of its fields before anything is written, so a database error's SQL and bound
values no longer reach the log from any of the 17 call sites that pass one
([ADR-0059](../../../explanation/decisions/adr-0059-an-error-passed-to-the-logger-is-reduced-to-an-allowlist.md)).
The same race of twelve registrations now logs eleven `Client error 409` lines with no address and
no hash. The C6 row above stays "Open" until a dated run confirms it (ADR-002), graded by an agent
and not by the session that wrote the fix. **Next: the dated run.**

**T2 — fix landed, not yet re-audited (2026-10-05).** The committed spec now describes the package:
the generator takes the app's name from `package.json`, and `bootstrap-fork.sh` rewrites the title
and cookie name in the spec it renames
([`fork-openapi-gate` D-04](../../initiatives/fork-openapi-gate/decisions.md)). On a fresh fork
named `acme-api` the spec is titled "Acme Api API", the gate exits 0 whatever `APP_NAME` the shell
exports, and the cookie the server sets is the cookie the spec names. Upstream the spec is
byte-identical. T2 stays open until a dated run confirms it (ADR-002); that run also grades C2,
whose residual this was.

**Correction to `audit-2026-10-05.md` (recorded 2026-10-05).** That audit's § 5 "A stale link" and
the second half of its T8 say a fork's `docs/reference/api/README.md` keeps the upstream spec
name. It does not: bootstrap renames it. The auditor had run `git checkout -- docs/reference/api`
on the scratch fork to undo a spec diff, which also reverted bootstrap's edit to that README, and
read the reverted file as a finding. Two untouched scratch forks, and a fresh one, have it renamed.
The dated file is immutable (ADR-002) and is left as written; this note is the correction.

**2026-10-05, second run — the dated run.** [`audit-2026-10-05-b.md`](./audit-2026-10-05-b.md)
confirms T1 and T2 closed, each reproduced, and S1, S2 and S8 again. It records the correction
above in its own § 5.

**C6 — still open, at P3 (2026-10-06).** T1's reproduction is closed and a top-level error is
reduced. An error nested inside a metadata object is not: `logger.error("x %j", { err })`, `%o`, an
error in an array, and an error five levels deep each wrote the address, the password hash and the
SQL, through the real logger with a real `DatabaseError`. No message in `src/` contains a format
token, so nothing reaches it today, which is what this row said of itself when it was written.
ADR-0059's sentence that nothing after its format holds an error object is not true and has to be
corrected with the fix. Finding U1;
[todo](../../todos/2026-10-06-todo-nested-error-payload-in-logs.md);
[`saas-reaudit-2026-10-05-b` D-04](../../initiatives/saas-reaudit-2026-10-05-b/decisions.md).

**C6 — U1 fix landed, not yet re-audited (2026-10-06).** The logger now sanitises every argument of
a log call, and every value already on the record, before the message is formatted: an error is
reduced wherever it sits, a sensitive key is masked before a token can print it, and an object at
the depth limit is written as `[Truncated]` and not passed through
([`log-redaction-coverage` D-07](../../initiatives/log-redaction-coverage/decisions.md); ADR-0059
amended). The four shapes of U1 write no address, no hash and no SQL. A subagent that was not told
what the fix does graded U1 closed and **C6 still open-progressed**, on a route that is not an
error: the cache middleware writes the cache key, which holds the user's search text, into three
`info` messages, and message text is never scanned
([todo](../../todos/2026-10-06-todo-cache-key-in-log-message.md)). The C6 row above stays "Open"
until a dated run grades it (ADR-002).

**C2 — graded open at P2 (2026-10-06); the owner's decision is in question, not a defect newly
found.** Put to a grader for the first time since it was closed by decision, C2 was kept open on
one case: a fork deployed without `APP_NAME` as a platform variable is branded Lakira, because the
image excludes `.env` and bootstrap writes the variable to `.env` only. Reproduced on the fork's
build. [`saas-audit-closeout` D-01](../../initiatives/saas-audit-closeout/decisions.md) accepted "a
fork with no `.env` and no platform variable" by name on 2026-09-24, and the fork tutorial states
the requirement. The run recorded the grader's grade and did not overrule it; reaffirming or
changing that decision is the owner's. Finding U2;
[todo](../../todos/2026-10-06-todo-fork-deployed-without-app-name.md);
[`saas-reaudit-2026-10-05-b` D-05](../../initiatives/saas-reaudit-2026-10-05-b/decisions.md).

**C2 — fix landed, not yet re-audited (2026-10-07).** The owner chose to change the default, not to
reaffirm the decision. With `APP_NAME` unset the app is now named after its own package, which
bootstrap renames and the image carries
([ADR-0060](../../../explanation/decisions/adr-0060-the-app-takes-its-name-from-its-package.md); kit
[`app-name-from-package`](../../initiatives/app-name-from-package/README.md)). On a fork bootstrapped
as `acme-api`, the production image started with no `APP_NAME` logs `service` as `acme-api`; the run
that reproduced U2 gave `lakira-backend`. A subagent that was not told what the fix does graded U2
closed. It kept C2 open-progressed on the first version of the fix, which read `package.json` from
the working directory alone; the merged version reads the entry script's own package first, and
that version has not been graded. The C2 row above stays as graded until a dated run (ADR-002).
What the review left is in
[this todo](../../todos/2026-10-07-todo-app-name-review-leftovers.md).

**C6 — cache-key fix landed, not yet re-audited (2026-10-08).** No log line prints a cache key any
more: the cache middleware and the invalidation helpers name an entry by its namespace and a short
hash of the key, and a pattern invalidation reports a count
([`log-redaction-coverage` D-08](../../initiatives/log-redaction-coverage/decisions.md)). A
subagent that was not told what the fix does graded those lines closed and **C6 still
open-progressed**, on a line anything can reach: a failed validation was logged with Zod's
messages, which repeat the value that was sent. That line, the client-error line, a search term
logged at `debug` and an unreadable cache entry are changed in the same commit (D-09). Left as they
are: `Database error: <message>`, which ADR-0059 accepts, and a startup error that prints a bad
connection URL, which is a credential and not request text
([todo](../../todos/2026-10-08-todo-startup-error-prints-connection-url.md)). The C6 row above stays
"Open" until a dated run grades it (ADR-002).

> **Fix-status convention:** flip `Open` → `Fixed (<commit SHA>)` as each lands; a caveat closed
> by decision rather than code cites the decision entry instead of a SHA. (Written with emoji
> markers until 2026-09-24.) When all six are closed, the verdict can be re-stated as **GOLD** and
> a new dated audit run produced per ADR-002. All six closed on 2026-09-24.

**2026-10-10 — the dated run.** [`audit-2026-10-10.md`](./audit-2026-10-10.md) grades every caveat
by subagent and reproduces each ground
([`saas-reaudit-2026-10-10` D-03](../../initiatives/saas-reaudit-2026-10-10/decisions.md)).

- **C2 — confirmed closed.** The code-review grader found no place a bootstrapped fork is still
  named after the template at runtime. The fork's production image, started with no `APP_NAME`,
  logs `service` as `acme-api`. U2 is closed.
- **C6 — U1 and the cache-key fix confirmed; open at P2 on two other routes.** Every route earlier
  graders named is closed and was reproduced. The grader kept the caveat open on V1, a rejected
  connection URL printed whole at startup
  ([todo](../../todos/2026-10-08-todo-startup-error-prints-connection-url.md)), and V2,
  `DB_LOGGING=true` with `LOG_LEVEL=debug` writing SQL with its values
  ([todo](../../todos/2026-10-10-todo-db-logging-writes-sql-values.md)).
- **C5 — open again at P2.** The grader counted T7 against the caveat itself: the scrubber leaves
  `request.url`, `query_string`, `user`, breadcrumbs and exception values (V3;
  [todo](../../todos/2026-10-10-todo-sentry-scrubber-leaves-url-user-breadcrumbs.md)). The code is
  as it was when earlier runs graded C5 closed with T7 beside it.
- **C4 — open again at P3.** The rule keeping `AppError` out of the domain layer misses the
  `@utils/` import spelling, has no negative case in the tests, and is absent for
  `src/shared/domain` (V4). No file uses the gap.
- **C3 — open again at P3.** One envelope everywhere; the spec documents a 429 on 7 of 47
  operations while the app-wide limiter can answer it on any (V5).

Two of these reopenings are a grader reading a caveat by its purpose and not its first wording.
Whether C5 and C6 mean "no personal data leaves by any route" or the narrower text in the table is
the owner's to settle before the next fix; the run's § 9 says why.

**The closing list (2026-10-10).** The owner settled that question the same day: each open caveat
closes on the routes named for it, C6 on V1 and V2, C5 on V3, C4 on V4 and C3 on V5, and a route a
grader finds later is a new finding that reopens no caveat
([ADR-012](./decisions.md#adr-012--a-caveat-closes-on-a-named-list-of-routes-accepted-2026-10-10)).

**C6 — V1 and V2 fixes landed, not yet re-audited (2026-10-10).** A startup error for a rejected
connection URL now names the variable and the reason and no part of the URL
([`log-redaction-coverage` D-10](../../initiatives/log-redaction-coverage/decisions.md)); the three
cases that printed a password on two lines print it on none. `DB_LOGGING=true` is refused in
production and is off for production migrations (D-11; ADR-0036 gains the row). A reviewer given
both findings as claims, and not told what the fix does, graded V1 and V2 closed and found no P0,
P1 or P2 on the startup path; its P3 notes are in
[this todo](../../todos/2026-10-10-todo-startup-and-config-review-leftovers.md). The C6 row above
stays as graded until a dated run (ADR-002).

**C5 — V3 fix landed, not yet re-audited (2026-10-10).** The scrubber now cuts the query string
from the request URL and from any URL in a header, a breadcrumb or a span, reduces `user` to its
id, cleans addresses, tokens and query strings out of exception and breadcrumb text, and has hooks
for transactions and spans, where a database span keeps its operation and loses its statement
([`log-redaction-coverage` D-12](../../initiatives/log-redaction-coverage/decisions.md)). Run
through the real SDK with a stub transport, the two envelopes it built held a test address 15 times
without the hooks and 0 times with them. A reviewer given V3 as a claim kept it open-progressed on
the first version, on console breadcrumb arguments and on address forms the pattern missed; both
are fixed, and that second version has not been graded. What it left is in
[this todo](../../todos/2026-10-10-todo-sentry-scrubber-review-leftovers.md). The C5 row above
stays as graded until a dated run (ADR-002).

**C4 — V4 fix landed, not yet re-audited (2026-10-11).** The rule that keeps `AppError` out of the
domain layer is now one regex on the file name, so the `@utils/` spellings and an extensionless
relative path are rejected, and it applies to `src/shared/domain` as well as to every feature's
domain ([`boundary-rule-residuals` D-07](../../initiatives/boundary-rule-residuals/decisions.md)).
`feature-boundaries.lint.test.ts` holds the negative cases, six spellings in each layer. A reviewer
given V4 as a claim graded it closed, and listed a route outside V4 that is wider than this rule: a
dynamic `import()` is not read by any boundary rule (P2, in
[this todo](../../todos/2026-10-11-todo-apperror-lint-rule-review-leftovers.md)). That route has a fix of its own since 2026-10-11, also not yet re-audited: dynamic imports, import
types and node's `module` package are refused under `src/` (D-08 of the same kit). The C4 row above
stays as graded until a dated run (ADR-002).

**C3 — V5 fix landed, not yet re-audited (2026-10-11).** The spec generator now adds the shared 429
to every operation that does not describe its own, so the committed spec documents it on 47 of 47
operations, and `scripts/validate-openapi.ts` fails when an operation has none
([`error-envelope-residuals` D-08](../../initiatives/error-envelope-residuals/decisions.md)). The
seven operations with a limiter of their own keep their text. A reviewer given V5 as a claim graded
it closed, matched every mounted route against the spec, and found nothing above P3. The C3 row
above stays as graded until a dated run (ADR-002).

**S9 — fix landed, not yet re-audited (2026-10-11).** Not a caveat's route. The readiness probe now
runs its database and Redis checks at most once per 2 second window and never two at once, and
holds a failed result like a good one
([`production-readiness` D-03](../../initiatives/production-readiness/decisions.md)). It stays
ahead of the rate limiter. A reviewer given S9 as a claim graded it closed and listed a route
outside it, the body parsers that run before the probes
([todo](../../todos/2026-10-11-todo-probes-run-after-body-parsers.md)).

**S10 — fix landed, not yet re-audited (2026-10-12).** Not a caveat's route. Compose publishes the
database, Redis, RabbitMQ and Mailpit on `127.0.0.1` only, and bootstrap generates the database
password into `.env` and `.env.test` together
([`fork-test-credentials` D-04](../../initiatives/fork-test-credentials/decisions.md)). Redis and
RabbitMQ keep their default credentials. A reviewer given S10 as a claim graded it open-progressed
on three points: the docs, which were not yet written, an `.env` left on the template's secrets by
a run that stops part-way, and a hand-copied `.env.test` beside a password the user chose. All
three were then fixed on the branch, and **that fix has not been graded**. What the review left is
in [a todo](../../todos/2026-10-12-todo-fork-bootstrap-review-leftovers.md).

**C6, C4, C3 — confirmed closed; C5 — still open (2026-10-12).** The dated run
[`audit-2026-10-12.md`](./audit-2026-10-12.md) § 4.1 graded each caveat against the routes ADR-012
names. **C6:** V1 and V2 graded closed and reproduced; six starts with a rejected URL printed no
password, and production refuses `DB_LOGGING=true`. SQL values still reach the development log at
`debug`, by design. **C4:** V4 graded closed and reproduced on nine spellings in both domain
layers. **C3:** V5 graded closed; 47 of 47 operations, and the validator fails a spec with one
removed. **C5:** V3 graded open-progressed. The five fields it named are cleaned and the three
hooks are wired, but a transaction's trace data carries `net.peer.ip` and `net.host.ip` when
tracing is sampled. Reproduced on the built server
([todo](../../todos/2026-10-12-todo-sentry-transaction-carries-peer-address.md)). Grading reasons:
[`saas-reaudit-2026-10-12` D-03 and D-04](../../initiatives/saas-reaudit-2026-10-12/decisions.md).

**C5 — W1 fix landed, not yet re-audited (2026-10-13).** The scrubber now judges a network address
by its value: an attribute holding one is dropped whatever the SDK calls it, and in free text, in a
URL's host and in a context it becomes `[address]`
([`log-redaction-coverage` D-13](../../initiatives/log-redaction-coverage/decisions.md)). A
transaction captured from the built server with tracing on held no address. A reviewer given the
claim graded the first version open-progressed on four other places an address rode; those are
fixed in the same change, and **that part has not been graded**. The row above stays as graded
until a dated run (ADR-002).

**S9 — confirmed closed; S10 — Compose half closed, script half open (2026-10-12).** Same run,
§ 4.3. S9: 17,552 probes ran three database checks. S10: the seven ports bind `127.0.0.1` and the
password is generated and not printed, but a hand-made `.env` whose `DB_USER` is not the
template's leaves `.env.test` on a different login (W3). The fixes made after the review of #157
were graded in this run.

**C5 — confirmed closed; C1 to C4, C6 confirmed again (2026-10-20).** The dated run
[`audit-2026-10-20.md`](./audit-2026-10-20.md) § 4.1. Every caveat closes on the routes ADR-012
names for it, graded by its grader and reproduced. The whole-purpose passes found routes outside
the lists, filed as new findings that reopen nothing: X3, X4, X5 and X13 beside C5 and C6, and X40
and X41 (P2) beside C4. Clean GOLD is held by X60 and X62, two P1 findings that are not caveats.

**C1 to C6 — confirmed closed a third time (2026-11-14).** The dated run
[`audit-2026-11-14.md`](./audit-2026-11-14.md) § 4.1. Each caveat graded on its named routes and
reproduced. Routes found beside them are new P3 findings that reopen nothing: Y1 and Y2 beside C5,
Y3 beside C6, Y40 and Y42 beside C4, Y23 beside C1. No caveat blocks the verdict; ADR-001's
criterion 3 and X62 do.

**C1 to C6 — confirmed closed a fourth time (2026-11-29).** The dated run
[`audit-2026-11-29.md`](./audit-2026-11-29.md) § 4.1. Each caveat graded on its named routes and
reproduced. C5 and C6 were graded open-progressed on their whole purpose with every named route
closed; under ADR-012 they count closed (kit D-06). Beside them, reopening nothing: Y1 and Y2
beside C5, Y3 and Y4 beside C6, Y40 to Y42, Y47 and Z41 beside C4, Z20 beside C3, Z24 beside C2,
Y23 beside C1. No caveat blocks the verdict; X62 does.

**C1 to C6 — confirmed closed a fifth time (2026-12-04).** The dated run
[`audit-2026-12-04.md`](./audit-2026-12-04.md) § 4.1. Each caveat graded on its named routes and
reproduced, C1 by a fork run. C3, C4, C5 and C6 were graded open-progressed on their whole purpose
with every named route closed; under ADR-012 they count closed (kit D-01 item 3). Beside them,
reopening nothing: Y1, Y2, X13's rest and Q6 beside C5, Y3 and Y4 beside C6, Y40 to Y42, Y47 and
Z41 beside C4, Z20 beside C3, Y23 beside C1. No caveat blocks the verdict; X62 does.

**C1 to C6 — confirmed closed a sixth time (2026-12-16).** The dated run
[`audit-2026-12-16.md`](./audit-2026-12-16.md) § 4.1. Each caveat graded on its named routes and
reproduced, C1 by a fork run. C4 and C5 were graded open-progressed on their whole purpose with
every named route closed; under ADR-012 they count closed (kit D-01 item 3); C1, C2, C3 and C6 were
graded closed. Beside them, reopening nothing: Q6 beside C5, Z41, Y45, Y49 and K41 beside C4, K20
and K21 beside C3. No caveat blocks the verdict; X62 does.

**C1 to C6 — confirmed closed a seventh time (2026-12-19).** The dated run
[`audit-2026-12-19.md`](./audit-2026-12-19.md) § 4.1. Each caveat graded on its named routes and
reproduced, C1 by a fork run. C1, C3 and C6 were graded open-progressed on their whole purpose with
every named route closed; under ADR-012 they count closed (kit D-01 item 3); C2, C4 and C5 were graded
closed. Beside them, reopening nothing: J20 beside C1, J21 beside C3, K41, Y45 and Z41 beside C4, Q6
beside C5, K5 and J5 beside C6. No caveat blocks the verdict, and X62 no longer does.

---

## 5. Possible issues — needs human judgment (not blockers)

These are conscious-design or low-risk items the audit surfaced for a human decision, not
defects to fix blindly:

- **Cross-org public-metric reference** — `originalMetricExists` is intentionally org-unscoped
  (documented) and returns only a boolean, for metric cloning. Confirm "public" content
  _should_ cross tenant boundaries for your product.
- **Login lockout fails open** when Redis is down (availability over security; ASVS V2.2.1).
- **TOCTOU on single-use tokens** — `VerifyEmail` (documented, idempotent → fine) and
  `ResetPassword` (undocumented) check-then-mark non-atomically; refresh tokens use a row lock.
- **JWT `verify()` doesn't pin `algorithms` / no `iss`/`aud`** (low risk; HS256 + `jsonwebtoken@9`).
- **Unauthenticated info disclosure** — `/health` returns `NODE_ENV`; `/ready` returns
  db/redis liveness (no versions leaked).
- **Express 4 (maintenance mode)** — source of several of the 8 medium advisories; Express 5 is GA.
- **`xss-clean@0.1.4` unmaintained** (tracked P2-4.6) — retire in favor of schema-layer escaping.
- **Migration lock at scale** — `changeColumn` NOT NULL + non-`CONCURRENTLY` index lock hot
  tables for a forker migrating a populated DB.

---

## 6. Audit lineage

| Date           | File                                                                   | Verdict                                                                                     | Scorecard                                                                                                                                                                                              |
| -------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-05-01     | [`audit-2026-05-01.md`](./audit-2026-05-01.md)                         | NOT fork-ready                                                                              | 26 pass / 21 partial / 18 fail — 7 P0, 17 P1, 11 P2                                                                                                                                                    |
| 2026-05-20     | [`audit-2026-05-20.md`](./audit-2026-05-20.md)                         | Shippable; not strictly fork-ready (self-audit)                                             | 52 pass / 9 partial / 4 fail — 0 P0, 4 P1, 9 P2                                                                                                                                                        |
| 2026-05-24     | [`audit-2026-05-24-independent.md`](./audit-2026-05-24-independent.md) | **GOLD WITH CAVEATS** (independent)                                                         | ADR-001 gate **PASS**; 6 caveats + 8 judgment items                                                                                                                                                    |
| 2026-06-05     | [`audit-2026-06-05.md`](./audit-2026-06-05.md)                         | **GOLD WITH CAVEATS — DOWNGRADED PENDING N1+N2+F1**                                         | All six gates re-run green; 2 new P0, 1 new HIGH, 6 P1, 6 P2, 4 P3 found                                                                                                                               |
| 2026-09-29     | [`audit-2026-09-29.md`](./audit-2026-09-29.md)                         | **GOLD WITH CAVEATS** (reconfirmed; clean GOLD blocked by C1)                               | ADR-001 gate **PASS** on Node 24; 47 pass / 14 partial / 4 fail; C1 reopened P1, C3 + C4 reopened P2; 0 P0, 6 new P2, 7 P3                                                                             |
| 2026-10-03     | [`audit-2026-10-03.md`](./audit-2026-10-03.md)                         | **GOLD WITH CAVEATS** (reconfirmed; clean GOLD blocked by C4, S1, S2)                       | ADR-001 gate **PASS** on Node 24; 49 pass / 12 partial / 4 fail; C1 + C3 closed, C4 open P2; 0 P0, 2 new P1, 8 new P2                                                                                  |
| 2026-10-05     | [`audit-2026-10-05.md`](./audit-2026-10-05.md)                         | **GOLD WITH CAVEATS** (reconfirmed; clean GOLD blocked by C6)                               | ADR-001 gate **PASS** on Node 24; 50 pass / 11 partial / 4 fail; C4, S1, S2 closed; C6 reopened P2; 0 P0, 0 P1, 2 new P2                                                                               |
| 2026-10-05 (b) | [`audit-2026-10-05-b.md`](./audit-2026-10-05-b.md)                     | **GOLD WITH CAVEATS** (reconfirmed; clean GOLD blocked by C6 and C2)                        | ADR-001 gate **PASS** on Node 24; 50 pass / 11 partial / 4 fail; T1, T2 closed; C6 open P3, C2 graded open P2; 0 P0, 0 P1, 1 new P2                                                                    |
| 2026-10-10     | [`audit-2026-10-10.md`](./audit-2026-10-10.md)                         | **GOLD WITH CAVEATS** (reconfirmed; clean GOLD blocked by C6, C5, C4, C3)                   | ADR-001 gate **PASS** on Node 24; 50 pass / 11 partial / 4 fail; U1, U2 and C2 closed; C6 and C5 open P2, C4 and C3 open P3; 0 P0, 0 P1, 3 P2 findings                                                 |
| 2026-10-12     | [`audit-2026-10-12.md`](./audit-2026-10-12.md)                         | **GOLD WITH CAVEATS** (reconfirmed; clean GOLD blocked by C5)                               | ADR-001 gate **PASS** on Node 24; 50 pass / 11 partial / 4 fail; C6, C4, C3 and S9 closed; C5 open P2; 0 P0, 0 P1, 3 P2 findings (W1 to W3)                                                            |
| 2026-10-20     | [`audit-2026-10-20.md`](./audit-2026-10-20.md)                         | **GOLD WITH CAVEATS** (reconfirmed; every caveat closed; clean GOLD blocked by X62 and X60) | ADR-001 gate **PASS** on Node 24; 53 pass / 8 partial / 4 fail; C5 closed, C1 to C4 and C6 confirmed; 0 P0, 2 P1 (X60, X62), 6 P2 findings                                                             |
| 2026-11-14     | [`audit-2026-11-14.md`](./audit-2026-11-14.md)                         | **NOT FORK-READY** (ADR-001 criterion 3 fails on category 1; clean GOLD blocked by X62)     | ADR-001 gate **FAIL** (category 1 at 67%); 49 pass / 12 partial / 4 fail; X60 and the six P2 closed; X62 open at P3; 0 P0, 0 P1, 8 new P2 findings                                                     |
| 2026-11-29     | [`audit-2026-11-29.md`](./audit-2026-11-29.md)                         | **GOLD WITH CAVEATS** (clean GOLD blocked by X62)                                           | ADR-001 gate **PASS** (category 1 at 83%); 49 pass / 12 partial / 4 fail; Y6, Y7 closed; X62 open at P3; 0 P0, 0 P1, 2 new P2 findings                                                                 |
| 2026-12-04     | [`audit-2026-12-04.md`](./audit-2026-12-04.md)                         | **GOLD WITH CAVEATS** (clean GOLD blocked by X62's worker half)                             | ADR-001 gate **PASS** (category 4 at 81%); 49 pass / 12 partial / 4 fail; Z40, Z22 closed; X62 open at P3; 0 P0, 0 P1, 3 new or raised P2 findings                                                     |
| 2026-12-16     | [`audit-2026-12-16.md`](./audit-2026-12-16.md)                         | **GOLD WITH CAVEATS** (clean GOLD blocked by X62's worker slots)                            | ADR-001 gate **PASS** (category 4 at 94%); 51 pass / 10 partial / 4 fail; Q1, Z1, S1 closed; X62 open at P3; 0 P0, 0 P1, 2 new P2 findings                                                             |
| 2026-12-19     | [`audit-2026-12-19.md`](./audit-2026-12-19.md)                         | **GOLD**                                                                                    | ADR-001 gate **PASS** (category 4 at 94%); 51 pass / 10 partial / 4 fail; X62, K3, K61 closed; 0 P0, 0 P1, 4 new P2 findings                                                                           |
| 2026-12-22     | [`audit-2026-12-22.md`](./audit-2026-12-22.md)                         | **NOT FORK-READY** (ADR-001 criterion 3 fails on category 1)                                | ADR-001 gate **FAIL** (category 1 at 75%, on J2 under the grader's stated standard); 48 pass / 14 partial / 3 missing; J60 to J64, #430, #375 and Q40's entity half confirmed closed                   |
| 2026-12-23     | [`audit-2026-12-23.md`](./audit-2026-12-23.md)                         | **GOLD**                                                                                    | ADR-001 gate **PASS** (category 1 at 83%). J2 and J1 confirmed closed, with #376's items; C1 to C6, S1, S2 and X62 hold. First run on ADR-013's grades. One new P2: G24 (#460)                         |
| 2026-12-28     | [`audit-2026-12-28.md`](./audit-2026-12-28.md)                         | **GOLD**                                                                                    | ADR-001 gate **PASS** (category 1 at 83%); 59 pass / 2 partial / 4 missing; G24, N6's fixed part, G2 and twelve SEC-20261226 findings confirmed closed; 0 P0, 0 P1, 2 P2 seen now (L20 #549, L45 #550) |

**Key disagreements the independent run raised with the 05-20 self-audit** (full evidence in
the dated file): security findings 1→8 medium; `svix` present transitively via `resend`;
`token-generator.ts` is a second `jwt.sign` path; the "no Sequelize leak in application" and
"drift closed / arch-test enforces" claims are overstated; the runtime branding "flips in one
shot" claim is false on a fresh fork; and the error-envelope Partial grade is stronger than graded.

---

## 7. 2026-06-05 consolidation (delta + fresh threat-surface re-audit)

The 2026-06-05 re-audit (`audit-2026-06-05.md`) ran a delta pass against everything tracked
above plus a fresh threat-surface scan. Two-pass parallel delegation to `architecture-auditor`
and `security-reviewer`. **Zero source code changes between 2026-05-24 and 2026-06-05** — the
five intervening commits are documentation/process only. The delta pass therefore largely
re-confirmed status. The fresh pass is where this re-audit earned its keep.

### Empirical gates — all six green (re-run, real exit codes)

| Gate                             | Exit | Notes                                                               |
| -------------------------------- | ---- | ------------------------------------------------------------------- |
| `npm run lint`                   | `0`  | Clean                                                               |
| `npm run typecheck`              | `0`  | Clean                                                               |
| `npm run test:unit`              | `0`  | **84 suites / 497 tests** in 65s                                    |
| `npm run test:integration`       | `0`  | Green                                                               |
| `npm run security:delta:check`   | `0`  | **8 medium, 0 high/critical** (unchanged)                           |
| `npm run security:gate:evaluate` | `0`  | `passed=true blocking=0 backlogWarnings=0`                          |
| `npm run docs:openapi:generate`  | `0`  | Regenerated spec **byte-identical** to committed (`git diff` empty) |

Strict ADR-001 fork-ready gate criteria: (1) zero P0 in the 05-24 baseline (still true);
(2) all gates green (true); (3) Cat 1/4/6/7/8/11 ≥ 80% (still true); (4) LICENSE + .env.example
(still true). The 2026-06-05 audit downgrades the **verdict** to "GOLD WITH CAVEATS —
DOWNGRADED PENDING N1+N2+F1" not because ADR-001 fails, but because the newly-surfaced
findings are exactly the kind a clean GOLD restatement should refuse to ignore.

### C1–C6 status — all open-unchanged (zero progress)

> **Historical: this records the 2026-06-05 run.** Its line references are from that date and
> no longer resolve. C1 and C3 have since been fixed and C2 partly so — the live table is the
> one in §4 above, not this one.

| ID  | Caveat                                | Status | Evidence                                                                                                                  |
| --- | ------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| C1  | Fork flow doesn't work as printed     | Open   | `scripts/bootstrap-fork.sh:144,153,182` unchanged                                                                         |
| C2  | Lakira branding leaks                 | Open   | `src/config/app-name.ts:4` unchanged                                                                                      |
| C3  | Error envelope inconsistent + undoc'd | Open   | `src/shared/middleware/error.ts:33,47,76,80` unchanged                                                                    |
| C4  | Architecture test too weak            | Open   | `__tests__/unit/architecture.test.ts:39–118` unchanged; concrete leak: `AppError` in `Metric.ts:3`, `MetricSettings.ts:1` |
| C5  | Sentry no `beforeSend`                | Open   | `src/server.ts:57–61` unchanged                                                                                           |
| C6  | Log-redaction suffix-anchored         | Open   | `src/config/sensitive-keys.ts:1` unchanged                                                                                |

### Newly surfaced findings (full details in `audit-2026-06-05.md` §6)

| ID               | Pri                              | Summary                                                                                              | Effort | ADR      |
| ---------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------- | ------ | -------- |
| N1               | ~~**P0**~~ **CLOSED 2026-08-23** | `viz`/`vizdash` Redis cache keys scoped by `userId` only — cross-org cache disclosure                | ≤1h    | ADR-009  |
| N2               | ~~**P0**~~ **CLOSED 2026-08-23** | `VisualizationInvalidationAdapter` missing `organizationId` parameter                                | ≤1h    | ADR-009  |
| F1               | ~~**HI**~~ **CLOSED 2026-08-23** | `DISABLE_RATE_LIMITING` has no `NODE_ENV=production` schema guard                                    | ≤30m   | ADR-010  |
| N3               | ~~P1~~ **CLOSED 2026-08-23**     | Cache-key tenant-scoping bug is systemic (metric / metric-log / cursor helpers)                      | ≤1d    | ADR-009  |
| N4               | P1                               | No `x-request-id` propagation across RabbitMQ; consumer outside ALS                                  | ≤1d    | —        |
| N5               | ~~P1~~ **CLOSED 2026-08-24**     | OpenAPI omits `/metrics/dummy` and `/metric-categories/dummy` (mounted in code, missing from spec)   | ≤1d    | —        |
| ADR-003 reopened | P1                               | Auth-flat vs metric-nested persistence layout disagreement (see §6 below; new ADR-011)               | ≤1d    | ADR-011  |
| N6–N11           | P2                               | Queue per-org tenancy, APM gap, Sequelize pool defaults, Redis client topology, stats N+1, JOIN drop | varies | —        |
| F2               | ~~P2~~ **CLOSED 2026-09-22**     | `SENTRY_DSN` redaction gap — closed by `21f12eb` (#105)                                              | ≤1h    | ADR-0028 |
| F3               | ~~P2~~ **CLOSED 2026-08-23**     | RabbitMQ `guest:guest` default — refused in production by `f5f28b9`                                  | ≤1h    | ADR-0036 |
| F4, F5           | P2                               | `/metric-logs/stats` unbounded range, `MetricSettings.create()` trust boundary                       | varies | —        |
| F6, F7 + minor   | P3                               | CORS normalization, `sameSite` doc gap, `x-request-id` validation, sample-rate clamp                 | varies | —        |

### 2026-06-05 contradiction with prior audits — surfaced explicitly

ADR-003 says "auth slice is the canonical reference." Reading current code, `shared/auth/infrastructure/persistence/` is **flat** while `metric/` and `metric-log/` use the nested
`{models, repositories, mappers}/` layout that ADR-003's own prose mandates. The 05-24
audit acknowledged this only obliquely via C4. ADR-011 (Proposed 2026-06-05) pins the
nested layout as canonical and migrates auth. ADR-003 amended in place (Proposed →
Accepted (revised 2026-06-05)).

### New ADRs landed with this re-audit

- **ADR-009** (Proposed) — Tenant scoping is required on every cache key. Driven by N1/N2/N3.
- **ADR-010** (Proposed) — Production-unsafe env switches must be refused at schema layer. Driven by F1/F3.
- **ADR-011** (Proposed) — Resolve the canonical-DDD-layout disagreement (nested wins). Driven by §5 contradiction.

### Recommended order (revised for 2026-06-05)

1. **Same-day** — N1 + N2 + F1 (cumulative ≤2h). Verdict cannot be re-stated as clean
   GOLD until these land.
2. **Within-week** — N3 / N4 / N5 + F2 / F3 / F4 + close C5 / C6 (all ≤1d each).
3. **Within-month** — close the long-tracked C1 / C3 / C4; resolve ADR-011 (auth persistence
   migration); land N7 (OpenTelemetry) / N8 (Sequelize pool tuning) / N9 (Redis client split).
4. **Defer-and-track** — N6 (per-org queue routing); Phase 8 subscription/billing.

---

## 8. Recommended next actions

Rewritten 2026-09-24. Items 1–3 of the previous list are done and item 4 mostly so; done items are kept here, struck, so
the list still reads as the history it is.

1. ~~**Close N1 + N2 + F1**~~ — done 2026-08-23 (`f5f28b9`).
2. ~~**Close C1 + C3**~~ — done (`8adf7b8`, `75cfdaa`).
3. ~~**Land C2, C5, C6 + F2 + F3**~~ — done: C5 + C6 `b28381a`, F2 `21f12eb`, F3 `f5f28b9`, C2
   closed by decision (2026-09-24, see its note in § 4).
4. **Strengthen the architecture test (C4)** — C4 itself is done (`78a05a1`, `3ce0c0e`,
   ADR-0044), and the ADR-009 cache-key org-scoping rule is in `architecture.test.ts`
   ("cache keys are tenant-scoped"). **The ADR-011 layout rule is not:** ADR-0037 is still
   Proposed and `shared/auth/infrastructure/persistence/` is still flat. That part stays open. It
   does not gate the verdict. **Update 2026-12-14:** ADR-0037 is Rejected (#320, Y48), so no
   layout is to be asserted and this item has nothing left open.
5. ~~**Produce a new dated `audit-YYYY-MM-DD.md` per ADR-002**~~ — done 2026-09-29:
   [`audit-2026-09-29.md`](./audit-2026-09-29.md). It did **not** restate GOLD: C1 reopened at P1,
   C3 and C4 at P2. What gates the restatement is still C1–C6, per ADR-008
   ([`saas-audit-closeout` D-02](../../initiatives/saas-audit-closeout/decisions.md)).
6. Phase 8 (subscription/billing) remains the only deferred initiative — open its kit when
   billing is up next.
7. ~~**Close C1**~~ — fix merged in #122 (ADR-0051), with `Fork Smoke` green; pending a dated run
   to confirm it (ADR-002). **Next: close the C3 and C4 residuals**
   ([`2026-09-29-todo-error-envelope-residuals.md`](../../todos/2026-09-29-todo-error-envelope-residuals.md),
   [`2026-09-22-todo-feature-boundary-rule-scope.md`](../../todos/2026-09-22-todo-feature-boundary-rule-scope.md)),
   **then** a new dated run to restate GOLD. ADR-008 restates GOLD only when C1–C6 are all closed,
   so an open C3 or C4 blocks it; they cannot ride along as caveats. (Corrected 2026-09-29: an
   earlier wording of this item said they could.) The run's other findings are in its § 6.
   **Update 2026-10-03:** both residual fixes landed: C4 in #123, C3 in #124 and #131 (`582c1b5`,
   ADR-0057). ~~**Next: the dated run.**~~ Done, see item 8.
8. **Dated run of 2026-10-03** — [`audit-2026-10-03.md`](./audit-2026-10-03.md). C1 and C3 are
   confirmed closed. It did **not** restate GOLD. **Next, in this order:** S1 (the cache replays
   error bodies as 200), S2 with S3 and S4 (a fork's OpenAPI gate and bootstrap ordering), the C4
   residual (S5, S6), **then** another dated run. Each has a todo dated 2026-10-03; the run's other
   findings are in its § 6.
9. **Dated run of 2026-10-05** — [`audit-2026-10-05.md`](./audit-2026-10-05.md). S1, S2 to S4,
   the C4 residual, S7 and S8 are confirmed closed. It did **not** restate GOLD: C6 is open again
   (T1). **Next, in this order:** T1 (a database error is logged with its bound values), **then**
   another dated run, with C2 put to a grader explicitly. After that T2 (a fork's spec describes
   the upstream), S9 and S10. The run's other findings are in its § 6.
10. **Second dated run of 2026-10-05** — [`audit-2026-10-05-b.md`](./audit-2026-10-05-b.md). T1
    and T2 are confirmed closed. It did **not** restate GOLD: the graders kept C6 open (U1, P3) and
    graded C2 open (U2, P2). **Next, in this order:** U1 (an error nested in log metadata), and the
    owner's decision on C2, **then** another dated run. After that S9, S10 and T3.
11. **Dated run of 2026-10-10** — [`audit-2026-10-10.md`](./audit-2026-10-10.md). U1, U2 and the
    cache-key fix are confirmed, and C2 is closed. It did **not** restate GOLD: the graders kept
    C6 and C5 open at P2 and C4 and C3 at P3. **Next, in this order:** the owner's call on the
    scope of C5 and C6; then V1 (startup URL), V3 (Sentry scrubber), V2 (`DB_LOGGING`), V4 (the
    lint rule) and V5 (429 in the spec); **then** another dated run. After that S9, S10 and T3.
    Done, see item 12; S9 and S10 were fixed before that run, at the owner's choice, and it
    graded them.
12. **Dated run of 2026-10-12** — [`audit-2026-10-12.md`](./audit-2026-10-12.md). C6, C4, C3 and
    S9 are confirmed closed. It did **not** restate GOLD: the grader kept C5 open at P2 on the
    peer address a Sentry transaction carries (W1). **Next, in this order:** W1, **then** another
    dated run, which can restate GOLD if C5 closes. After that W2 (`JWT_SECRET` has no minimum
    length), W3 with T3 (the fork bootstrap and a name or database user it did not expect), W4
    and R11. The run's other findings are in its § 6.
13. **Dated run of 2026-10-20** — [`audit-2026-10-20.md`](./audit-2026-10-20.md). C5 is confirmed
    closed, and with it every caveat ADR-008 named. It did **not** restate GOLD: two P1 findings
    in the queue worker block it, X62 (email jobs stall on the connection pool) and X60 (the
    consumer cancel does nothing). **Next, in this order:** X60, X62, **then** another dated run,
    which can restate GOLD. After that X1, X61, X63, X20, and X40 with X41. The run's other
    findings are in its § 6; each has a row in the backend debt register. **Since then (2026-10-25):**
    X60, X62 and the six P2 findings are fixed (#198 to #203, register rows B-74 to B-80); a dated
    run is owed to confirm them. Done, see item 14.
14. **Dated run of 2026-11-14** — [`audit-2026-11-14.md`](./audit-2026-11-14.md), issue #299. X60
    and the six P2 findings of 2026-10-20 are confirmed closed; X62 is narrowed to a P3. The verdict
    falls to **NOT FORK-READY**: ADR-001 criterion 3 fails on category 1, at 67%, on Y6 (a password
    change revokes no session) and Y7 (the email changes on a bearer token alone and stays
    verified). **Next, in this order:** Y6 (#308), Y7 (#309) and X62 (#310), **then** another
    dated run, which can restate GOLD if all three close. After that the other P2 findings: Y61
    (#312), Y62 (#313), Y20 (#314), Y22 (#315), Y11 (#311) and Y64 (#316); the P3 findings are
    bundled in #317 to #320. Each finding is a GitHub issue (ADR-0085); the run's § 6 lists them,
    and "what's next" is the issue query, not this list. Done, see item 15.
15. **Dated run of 2026-11-29** — [`audit-2026-11-29.md`](./audit-2026-11-29.md), issue #363. Y6
    and Y7 are confirmed closed and ADR-001 passes again: the verdict returns to **GOLD WITH
    CAVEATS**. X62 is narrowed to the API process's own sends and still blocks a clean GOLD.
    **Next:** X62 (#310), **then** another dated run, which can restate GOLD if it closes and
    nothing new gates it. The new P2 findings, Z22 and Z40, and Y22's rest are issues; "what's
    next" is the issue query, not this list. Done, see item 16.
16. **Dated run of 2026-12-04** — [`audit-2026-12-04.md`](./audit-2026-12-04.md), issue #384. The
    API process no longer holds a connection for a send, and Z40 and Z22 are confirmed closed; the
    verdict stays **GOLD WITH CAVEATS**. X62 is narrowed to the worker, whose job holds the user's
    rows while it sends. **Next:** X62's worker half (#310), **then** another dated run, which can
    restate GOLD if it closes and nothing new gates it. The new or raised P2 findings, Q1, Z1 and
    Q40, are issues; "what's next" is the issue query, not this list. Done, see item 17.
17. **Dated run of 2026-12-16** — [`audit-2026-12-16.md`](./audit-2026-12-16.md), issue #418. No
    job or request holds a connection or the user's rows for a send, and Q1 and Z1 are confirmed
    closed; the verdict stays **GOLD WITH CAVEATS**. X62 is narrowed to the worker's slots, which a
    job keeps through its send (K60). **Next:** X62's slots (#310), **then** another dated run,
    which can restate GOLD if it closes and nothing new gates it. The new P2 findings, K3 and K61,
    are issues; "what's next" is the issue query, not this list. Done, see item 18.
18. **Dated run of 2026-12-19** — [`audit-2026-12-19.md`](./audit-2026-12-19.md), issue #431. X62, K3
    and K61 are confirmed closed and the verdict is **GOLD**. **Next:** the open P2 findings, J2 through
    its private advisory, J60 to J62 and #430 as issues, and Y64 (#316), which waits on the owner.
    Another dated run is owed when a fix needs confirming or before the base is recommended at a later
    commit. "What's next" is the issue query, not this list. Done, see item 19.
19. **Dated run of 2026-12-22** — [`audit-2026-12-22.md`](./audit-2026-12-22.md), issue #442. J60 to
    J64, #430, #375's items and Q40's entity half are confirmed closed. The verdict falls to **NOT
    FORK-READY**: ADR-001 criterion 3 fails on category 1, at 75%, on J2 under the grader's stated
    standard; no code regressed. **Next, in this order:** J2 through its private advisory, with the
    owner's definitions for the scorecard, **then** another dated run, which can restate GOLD if J2
    closes and nothing new gates it. The new P3 findings are issues; "what's next" is the issue query,
    not this list. Done, see item 20.
20. **Dated run of 2026-12-23** — [`audit-2026-12-23.md`](./audit-2026-12-23.md), issue #456. J2, J1 and
    #376's items are confirmed closed and the verdict is **GOLD**. **Next:** G24 (#460), the one new P2;
    Y64 (#316) and #417 wait on the owner. The new P3 findings are #461 to #464. Another dated run is owed
    when a fix needs confirming or before the base is recommended at a later commit. "What's next" is the
    issue query, not this list. Done, see item 21.
21. **Dated run of 2026-12-28** — [`audit-2026-12-28.md`](./audit-2026-12-28.md), issue #548. G24, N6's fixed
    part, G2 and twelve findings of the security audit are confirmed closed and the verdict is **GOLD**. **Next:** L20
    (#549) and L45 (#550), the two P2s it saw; Y64 (#316) waits on the owner. The P3 findings are in #549, #550, #552 and
    #551. Another dated run is owed when a fix needs confirming or before the base is recommended at a later commit.
    "What's next" is the issue query, not this list.

---

## 9. Related documents

- [`audit-2026-12-28.md`](./audit-2026-12-28.md) — **current authoritative audit** (five graders on Opus, the two security ones at xhigh effort, from a session that wrote none of the window, fork dry-run, live reproductions, full re-grade on Node 24)
- [`audit-2026-12-23.md`](./audit-2026-12-23.md) — prior authoritative audit
- [`audit-2026-12-22.md`](./audit-2026-12-22.md) — prior authoritative audit
- [`audit-2026-12-19.md`](./audit-2026-12-19.md) — prior authoritative audit
- [`audit-2026-12-16.md`](./audit-2026-12-16.md) — prior authoritative audit
- [`audit-2026-12-04.md`](./audit-2026-12-04.md) — prior authoritative audit
- [`audit-2026-11-29.md`](./audit-2026-11-29.md) — prior authoritative audit
- [`audit-2026-11-14.md`](./audit-2026-11-14.md) — prior authoritative audit
- [`audit-2026-10-20.md`](./audit-2026-10-20.md) — prior authoritative audit
- [`audit-2026-10-12.md`](./audit-2026-10-12.md) — prior authoritative audit
- [`audit-2026-10-10.md`](./audit-2026-10-10.md) — prior authoritative audit
- [`audit-2026-10-05-b.md`](./audit-2026-10-05-b.md) — prior authoritative audit
- [`audit-2026-10-05.md`](./audit-2026-10-05.md) — prior authoritative audit
- [`audit-2026-10-03.md`](./audit-2026-10-03.md) — prior authoritative audit
- [`audit-2026-09-29.md`](./audit-2026-09-29.md) — prior authoritative audit
- [`audit-2026-06-05.md`](./audit-2026-06-05.md) — prior authoritative audit
- [`audit-2026-05-24-independent.md`](./audit-2026-05-24-independent.md) — earlier authoritative audit
- [`audit-2026-05-20.md`](./audit-2026-05-20.md) · [`audit-2026-05-01.md`](./audit-2026-05-01.md) — prior runs
- [`decisions.md`](./decisions.md) — ADR-001 (fork-ready gate) … ADR-008 (GOLD WITH CAVEATS) · **ADR-009 (cache-key org scoping, 2026-06-05)** · **ADR-010 (prod env switch refusal, 2026-06-05)** · **ADR-011 (canonical persistence layout, 2026-06-05)**
- [`iteration-plan.md`](./iteration-plan.md) — eight-phase roadmap
- [`README.md`](./README.md) — kit overview + re-audit recipe
- `SAAS-BASE-CHECKLIST.md` (repo root) — public one-pager (update to point here per ADR-002)
- Per-phase kits: `../{jwt,observability,email-verification,multi-tenancy,feature-vertical-slice-migration,forkability,production-readiness}/`
