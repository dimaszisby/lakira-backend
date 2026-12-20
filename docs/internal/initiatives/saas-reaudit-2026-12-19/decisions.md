# SaaS re-audit, dated run of 2026-12-19 — Decisions Log

`D-NN` entries scoped to this kit. ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012) refer to
`docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last run" is
`audit-2026-12-16.md` and its kit, `saas-reaudit-2026-12-16`.

---

## D-01, the verdict rule, fixed before the evidence

- **Status:** Accepted (approved by the owner in the plan) · **Date:** 2026-12-19

**Context.** The last run closed eight of nine GOLD conditions; X62 stayed open at P3 on the worker's
slots. K3 and K61 were new P2s. All three are recorded fixed and none is confirmed. When this was
written the main thread had read the rules files, the issue bodies, the window's commit subjects and
file names, and lines of `configuration.md` that describe the slot and prefetch behaviour; it had not
read the window's `src/` changes.

**Decision.**

1. **ADR-001** is evaluated criterion by criterion. Its six commands run on Node 24 after a clean
   `npm ci`, on the host and in a Linux container like CI's. Green on both passes criterion 2. A
   failure on either fails it, unless the main thread reproduces a cause outside the repository's code;
   that reading goes to the owner.
2. **Outcomes, in this order:**
   1. any ADR-001 criterion fails: **NOT FORK-READY**, naming it;
   2. ADR-001 passes, every GOLD condition is closed-confirmed and no P1 stands unrefuted: **GOLD**,
      naming every open P2 and P3;
   3. otherwise **GOLD WITH CAVEATS**, naming what blocks.
3. **The GOLD conditions are nine:** C1 to C6, S1 and S2, read against the routes ADR-012 names (C1 by
   the fork run), and X62. X60 is a regression read: found open, it becomes a tenth. A caveat graded
   open-progressed on its whole purpose with every named route closed counts as closed.
4. **X62 is closed-confirmed only when** the queue grader, told the claim and not the fix, grades it
   closed **and** the main thread reproduces it closed. Either missing means open.
   - **The claim:** while an email job or request waits on the mail provider, in either process, it
     holds something other work needs (a pooled connection, the user's rows, or a slot shared across
     the worker's queues), so slow sends hold back requests and jobs that send nothing.
   - **The boundary, as ADR-012 draws it for a caveat:** a ground outside those three is a new finding
     with its own id and severity and does not reopen X62. That includes a wait confined to one email
     queue behind that queue's own sends. It is measured (pool 2, default prefetch, twelve 9 s reset
     sends, then a job on that queue that sends nothing) and, if it waits, goes to the grader.
   - **K60, three runs each with a control:** `DB_POOL_MAX=2`, a 9 s sender, a dummy-log job queued
     once (a) two sends and (b) twelve sends across the email queues are in flight or waiting. Closed:
     its first rows land in under 2 s in every run, and every email owed is sent once.
   - **The lock case, three runs and a control:** a live reset link, a reset job sending for 9 s, a
     password change for that user, a refresh 300 ms later. Closed: 200 and 401, each under 2 s, and
     the email is sent.
   - **The pool runs:** pool 5 with a 3 s sender, pool 2 with 3 s, pool 1 with 9 s, twelve verification
     jobs each; and pool 1, 9 s, jobs on every email queue, prefetch 12. Closed: no job into retry on
     the acquire timeout, every email owed sent once, no connection idle in a transaction over 1 s.
   - **The API process:** twenty invites at once, pool 2, a 9 s sender, queue off and then broker
     stopped after boot. Closed: no 500, no acquire timeout, nothing idle in a transaction over 1 s,
     the slowest profile read under 2 s.
5. **K3** (the claim: `/auth/switch-org` turns any current access token into a new 30-day refresh
   session and ends the victim's). Not a GOLD condition. Closed-confirmed only when its grader grades it
   closed and, in three trials of each case:
   - no cookie, a forged cookie, a spent cookie, a logged-out cookie: refused with a 4xx and no refresh
     cookie set, to the caller's own organization and to another of theirs;
   - another user's live cookie: the same, and both users' sessions still refresh afterwards;
   - a live cookie from the same user's other session: the number of live sessions does not grow, and
     the session not sent still refreshes;
   - a refused switch with no cookie leaves the victim's session refreshing;
   - the control, the caller's own cookie: 200, the new cookie refreshes, the old one does not.
6. **K61** (the claim: a Redis outage fails every limited route, and stops the API when Redis is down
   from boot, whatever `REDIS_REQUIRED` says). Not a GOLD condition. Run in the production image,
   `NODE_ENV=production`, Postgres over TLS, rate limiting on, queue off, `RATE_LIMIT_LOGIN_MAX=10`;
   each login names a fresh address. Closed-confirmed only when its grader grades it closed and:
   - **`false`, down from boot and stopped after boot:** for 60 s of outage, past the retry budget,
     every login answers 401 or 429, never a 5xx, in under 2 s; the limit still trips at its maximum;
     the process is up at the end; no "Unhandled Rejection";
   - **`true`, both:** no request answers a 5xx or takes over 2 s while the process is up (a refused
     connection is allowed, and `/ready` may answer 503); the process stops on its own within 60 s, not
     through "Unhandled Rejection".
7. **Evidence without a bar:** Redis paused rather than stopped, Redis returning after 10 s and 60 s
   (#430), the login lockout during an outage (#417). What they show is put to the queue grader as a
   fact to grade; the main thread grades nothing.
8. **A new finding:** a P0 fails ADR-001. A P1 the main thread reproduces, or cannot refute by
   reproduction, blocks GOLD. P2 and P3 are filed and named and do not gate. K3 or K61, if not
   confirmed, stays an open P2 on the same terms.
9. **The carried items** are graded and reported, and are not conditions. #415 is replayed, three
   attempts with each token kind. Q1 and Z1 are rerun at the last run's bars (at most five 401s of
   thirty; 0 of 20 sessions kept): one that fails is a new finding at its grader's severity. The run
   reopens no closed issue.
10. **#417.** Answered before the run ends: graded by whether the code matches the answer. Unanswered:
    reported as waiting on the owner.
11. **Who grades.** A grader's grade stands unless a reproduction refutes it. The main thread
    originates no grade and changes no severity.
12. **The test gate.** Green on the first run is green. A failure is run twice more: seen twice, it is a
    failure; seen once, it is recorded and gets a flake issue. A Jest worker killed for memory goes to
    the owner under item 1.
13. **The scorecard.** An item moves only on a grader's grade or a new finding, reproduced where it can
    be run.

**Options considered.** Leaving X62 without a boundary: rejected, ADR-012 records why no fix can then
close it. Drawing the boundary after the grade: rejected, that is the main thread grading. K60 in the
two-send shape alone, as #431 states it: kept as (a), with (b) added, because two sends on two slots
would miss a limit that bites only at more. Making K3 or K61 a condition: rejected, they are P2s.

**Consequences.** GOLD can be restated only if ADR-001 passes, X62 closes on both halves and no P1
stands. One grade the main thread cannot refute is enough to end at GOLD WITH CAVEATS.

## D-02, method

- **Status:** Accepted (approved by the owner in the plan) · **Date:** 2026-12-19

**Decision.** The last run's published method, with these points:

- **Lanes**, four graders in parallel on Opus at high effort, each with a fresh pass:
  - `security-reviewer`: **K3**; C5, C6, S1; Q1 and Z1 as regression reads; K2, K4, K5 (#422) and the
    open security P3s (#389); ADR-0120; categories 1 and 4.
  - `code-reviewer`, fork and API: C1 by reading, C2, C3, S2; **K20, K21**; K22 to K27 (#423); #416,
    W7 (#403), the rest of #390; categories 2, 6, 7 and 11.
  - `code-reviewer`, queue and lifecycle: **X62 first, K60 with it; K61**; X60, #415, #430, Y64, Y65,
    #417 as item 10 says; K62 to K65 (#425), the queue ids of #426, the rest of #376 and #392; ADR-0119
    and ADR-0121; categories 5 and 8.
  - `architecture-auditor`: C4; Q40's entity half, #410; K40 to K46 (#424), Y45 (#426), the rest of
    #375 and #391; the registry 0001 to 0121; the rules files against the code; categories 3, 9, 10.
  - An id the prompts miss gets a supplementary grader, not a main-thread reading.
- **What a grader is told:** each claim in the words of the audit or issue that raised it, never its
  fix. It reads `CLAUDE.md` and `.claude/rules/` as claims; ignores `docs/internal/`, PR and issue text,
  git history and its memory; reads an ADR only after grading from the code; runs nothing; writes only
  its report; lists its slips, the rules-file exposure among them.
- **What the main thread reads:** nothing under `~/.claude/projects/` beyond the memory index, and
  nothing in `.git/` beyond `env.sh`, the Node builds and this run's folder. Issue bodies for claims
  only. Scripts and prompts are new.
- **Finding ids are `J`**, unused by every earlier run: J1 to J19 security, J20 to J39 fork and API,
  J40 to J59 architecture, J60 to J79 queue and lifecycle.
- **Order:** graders only read, so they run beside the gates. Timed reproductions run with nothing else
  running. Unit and integration never run together.
- **Runtime:** the newest official Node 24 ahead of the build `env.sh` names.

**Known exposure, recorded and not prevented.** Every grader loads the rules files, which describe the
fixes of X62, K3 and K61. The main thread's memory index names two of them as fixed.

**Options considered.** Reusing the last run's scripts: rejected, the owner's rule for this session.
Letting graders run tests: rejected, it mixes grading with reproduction.

**Consequences.** Results compare with the last run by the method its audit states, not by shared code.

## D-03, where results are recorded

- **Status:** Accepted (approved by the owner in the plan) · **Date:** 2026-12-19

**Decision.** Results go in the dated audit's § 4 by id and issue number; the register and dated todos
are untouched. #310 and #420 are closed, with the owner's OK and a comment citing the audit, only if
D-01 confirms them; otherwise each gets this run's grade and stays open. K3's result goes to the owner
as a note for its advisory, which they close or publish. New findings are drafted to
`.git/ISSUE_BODY-reaudit-1219-*` with labels. A new security finding someone could exploit is drafted
as a private advisory instead; the public audit then gives its id, severity and area, and says the
details are withheld.

**Options considered.** Publishing every security finding in full, as earlier runs did: rejected, the
repository is public and `docs/reference/issue-tracker.md` sends security problems to private reporting.

**Consequences.** Such a finding still counts in the verdict and is named there.

## D-04 — X62 is closed-confirmed, on both halves

- **Status:** Accepted
- **Date:** 2026-12-19

**Context.** D-01 item 4 asks for the queue grader's grade and the reproductions, and fixes the
boundary: a connection, the user's rows, or a slot shared across the worker's queues.
**Decision.** Closed-confirmed. The grader, told the claim and not the fix, graded X62 and K60
closed. Every bar was met: K60 in both shapes, the lock case, four pool runs, and the API process
with the queue off and with the broker stopped. Every loaded run showed its sends in flight.
**Options considered.** Reading the per-queue wait as X62 still open: a job that sends nothing, on
the reset queue behind ten 9 s sends, waited about 8.2 s against about 40 ms in the controls. Item 4
put that outside X62 before the evidence, so it went to the queue grader as a new fact, who graded it
accepted behaviour: the prefetch is a documented, configurable bound on one queue's sends.
**Consequences.** #310 can close with the owner's OK. The wait is reported and has no id; the
comments and the ADR-0119 sentence that deny it are noted in the audit.

## D-05 — K3 is closed-confirmed

- **Status:** Accepted
- **Date:** 2026-12-19

**Context.** D-01 item 5 asks for the security grader's grade and three trials of each case.
**Decision.** Closed-confirmed. The grader graded it closed, and all 48 cases met the bar.
**Options considered.** Holding it open on J2: rejected, J2 is a different finding, with its own id and
severity.
**Consequences.** The result goes to the owner as a note for the draft advisory. The fix is on `dev`
only, and its promotion still waits on the frontend.

## D-06 — J1 and J2 are withheld from the public record

- **Status:** Accepted
- **Date:** 2026-12-19

**Context.** D-03 sends a new security finding someone could exploit to a private advisory. The
security grader raised J1 to J6, all P3 at first; J2 is P2 since D-08.
**Decision.** J1 and J2 are drafted as private advisories, and the audit gives their id, severity
and area only. J3 to J6 are published: each needs a database failure, a misconfiguration outside
production or a Redis outage, or lets a caller fail only their own request.
**Options considered.** Publishing all six, as earlier runs did: rejected by D-03. Withholding all
six: rejected, it would hide four findings that give nobody access to anything.
**Consequences.** The graders' reports stay in `.git/`, and no public file says how J1 or J2 works.

## D-07 — K61 is closed-confirmed

- **Status:** Accepted
- **Date:** 2026-12-19

**Context.** D-01 item 6 asks for the queue grader's grade and four rows in the production image.
**Decision.** Closed-confirmed. The grader graded it closed, and each row met its bar: no 5xx, no
login over 188 ms, the limit tripped at 10, `false` still up after 62 s, and `true` stopped through
its own shutdown within the 60 s.
**Options considered.** Holding it open on #430, reproduced here after a 60 s outage: rejected, #430
is the client never reconnecting, which the claim does not cover. Holding it open on J60, a Redis
that hangs: rejected, the limiters answer then too, and the stalled callers are caches.
**Consequences.** #420 can close with the owner's OK. #430 stays open at P2.

## D-08 — J2 goes from P3 to P2, by its grader

- **Status:** Accepted
- **Date:** 2026-12-19

**Context.** The grader set J1 to J6 at P3 by reading, then was given the main thread's measurements
of J1 to J5 as facts. It kept J1, J3 and J4 at P3 and named one further run that would change J2.
**Decision.** The run was made, at the default rate limits, and showed what the grader had named. The
grader raised J2 to P2 and gave its reasons for not going to P1. The main thread set no severity.
**Options considered.** Leaving J2 at P3 without the run: rejected, a P1 would block GOLD, so the
grade had to rest on the strongest evidence available.
**Consequences.** J2 does not gate the verdict (D-01 item 8). It is the most severe of the new
security findings, and its advisory is drafted first.

## D-09 — C1 is closed on its route; J20 does not reopen it

- **Status:** Accepted
- **Date:** 2026-12-20

**Context.** Every step the tutorial prints exited 0 on a fresh fork, `npm test` included. The fork's
`format:check` exited 1 on four Markdown files that bootstrap had edited (J20).
**Decision.** C1 is closed: its route is a fork's printed steps, and D-01 item 3 takes its grade from
them. J20 is a finding beside it, at the P3 its grader gave it, as ADR-012 treats a ground outside a
caveat's routes.
**Options considered.** Holding C1 open on J20: rejected, the printed steps do not run `format:check`,
and the grader had graded J20 separately before the run.
**Consequences.** C1 does not block GOLD.

## D-10 — The verdict is GOLD

- **Status:** Accepted
- **Date:** 2026-12-20

**Context.** All evidence D-01 asks for is in. The graders raised no P0 and no P1. Eight P2 findings are
open, four of them new: J2, J60, J61 and J62.
**Decision.** GOLD, by D-01 item 2: ADR-001 passes on every criterion, the nine conditions are
closed-confirmed, and no P1 stands. The audit names every open P2 and P3 beside the verdict.
**Options considered.** GOLD WITH CAVEATS because of the new P2s: rejected, D-01 item 8 says a P2 is named
and does not gate, and the rule was fixed before the evidence. Putting J60 to J62 back to their grader:
not needed, the runs showed what it had described at P2, and less in one state (a Redis out of memory
still lets writes answer 201).
**Consequences.** The live documents say GOLD and name the open P2s in the same paragraph, so the word is
not read as "nothing is open".
