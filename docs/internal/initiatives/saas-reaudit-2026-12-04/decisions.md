# SaaS re-audit, dated run of 2026-12-04 — Decisions Log

`D-NN` entries scoped to this kit. ADR numbers without four digits (ADR-001, ADR-002, ADR-008,
ADR-012) refer to `docs/internal/audits/saas-readiness/decisions.md`, not the global registry.
"The last run" is `audit-2026-11-29.md` and its kit, `saas-reaudit-2026-11-29`. Register ids
(`B-NN`) are rows of the frozen `docs/internal/initiatives/backend-debt-register/register.md`.

---

## D-01 — The verdict rule, fixed before the evidence

- **Status:** Accepted (approved by the owner in the plan, 2026-12-04)
- **Date:** 2026-12-04

**Context.** The last run put the base at GOLD WITH CAVEATS: ADR-001 passes, and of its nine GOLD
conditions eight hold closed. X62 (#310) is open-progressed at P3 on the grader's API ground,
which reproduced: twenty invites at once on a pool of two, with a 9 s sender, answered four to six
500s on the acquire timeout, and a profile read took up to 71 s (its D-08). X62 is recorded fixed
in #377 (ADR-0105), and Z40, Z22 and Y22's rest in #379, #381 and #383. No dated run has seen any
of these fixes. #378, filed from the review of #377, says the fix opens a window in which a
fallback's email can be lost. Written before a gate is run or a grader is started.

**Decision.**

1. **ADR-001** is evaluated criterion by criterion. Its six commands run on Node 24 after a clean
   `npm ci`, on the macOS host and in a `node:24-bookworm` container laid out like CI's
   integration job, with the other CI gates reported beside them. Green on both: criterion 2
   passes. A failure on either fails it, unless the main thread reproduces a cause outside the
   repository's code; the reading then goes to the owner with both sets of numbers, as in the last
   run's D-04 and D-07, and the main thread does not decide it.
2. **Outcomes, in this order:**
   1. any ADR-001 criterion fails: **NOT FORK-READY**, naming the criterion, and no GOLD label;
   2. ADR-001 passes, every GOLD condition is closed-confirmed and no P1 stands unrefuted:
      **GOLD**, naming every open P2 and P3;
   3. otherwise: **GOLD WITH CAVEATS**, naming what blocks.
3. **The GOLD conditions are nine:** C1 to C6, S1 and S2, each a regression read against the
   routes ADR-012 names (C1 by the fork run), and **X62**. X60, closed-confirmed by the last two
   runs, is a regression read: found open again, it becomes a tenth condition. A caveat graded
   open-progressed on its whole purpose with every named route closed counts as closed, as the
   last run's D-06 read ADR-012.
4. **X62 is closed-confirmed only when** the queue grader, told the claim and not the fix, grades
   it closed **and** the main thread reproduces both processes closed. Either half missing means
   open, and #310 stays open with this run's grade. The claim: an email job, in either process
   that can run one, holds a pooled database connection while it waits on the mail provider, so
   slow sends starve requests and jobs that need none.
   - **The worker:** the last run's four runs: pool 5 with a 3 s sender, pool 2 with 3 s, pool 1
     with 9 s, each with twelve verification jobs queued before the worker starts; and pool 1, a
     9 s sender, jobs on every email queue at once and `RABBITMQ_PREFETCH=12`. Closed means no job
     fails into retry on the acquire timeout, no connection sits `idle in transaction` waiting on
     a second, and every email owed is answered.
   - **The API process:** twenty verified inviters, each in an organization of their own,
     inviting at once, `DB_POOL_MAX=2`, a stand-in sender answering after 9 s; once with the queue
     off (the default) and once with the broker stopped after boot; a profile read timed once a
     second alongside, and `pg_stat_activity` sampled once a second. Closed means: no invite
     answers 500; no `SequelizeConnectionAcquireTimeoutError` in the log; no connection is
     `idle in transaction` for longer than 1 s in any sample; and the slowest profile read is
     under 2 s. The last run measured 60.0 s to 71.2 s for that read; the acquire timeout is 60 s
     (`src/config/db.ts:25`).
5. **A new finding:** a P0 fails ADR-001. A P1 the main thread reproduces, or cannot refute by
   reproduction, blocks GOLD and is named in the verdict; a P1 whose ground a reproduction
   refutes is recorded with the reproduction and the grader's severity, and does not block. P2
   and P3 findings are filed and named in the verdict, and do not gate.
6. **#378** is graded and reported, and is not a condition. Graded P1 or higher, it is treated as
   a new P1 under item 5.
7. **The owed items** are graded and reported, and are not conditions: **Z40, Z22 and Y22's
   rest**, each with a grade and a reproduction; **Y63, Y65, Y67 and Y64**, each graded or listed
   as not graded with the reason; every issue closed in the window. One found not to hold gets a
   new issue at its grader's severity; the run reopens no closed issue.
8. **Who grades.** A grader's grade stands unless the main thread refutes it with a reproduction;
   a different reading of the code is not a refutation. The main thread originates no grade on a
   fix, a caveat or a scorecard item, and regrades no severity. Only closed-confirmed counts.
9. **The test gate.** Green on the first run is green. A failure is run twice more; a failure seen
   twice is a failure, and one seen once is recorded and gets a flake issue. #372, the Jest
   worker killed for memory in a 6 GB Docker VM, is that issue for a kill of that kind; a kill
   seen once is recorded against it, not filed again.
10. **The scorecard.** An item moves only on new evidence: a grader's grade on its driver, or a
    new finding, reproduced where it can be run.

**Options considered.** Keeping the last run's X62 test unchanged, the worker runs only: rejected,
its own D-08 found the open ground in the API process, and #384 names both. Writing the API
process's closed state as "fewer 500s than last time": rejected, a fix either takes the send off
the connection or it does not, and a relative bar would bend to the numbers. A profile-read bar
near the acquire timeout: rejected, a read that waits tens of seconds is the defect itself; 2 s
leaves room for twenty concurrent short transactions on two connections and none for a 9 s send.
Making #378 a GOLD condition: rejected, #384 says it gates only at P1 or higher, which item 5
already covers.

**Consequences.** The run can restate GOLD only if ADR-001 passes, X62 closes in both processes,
and no new P1 stands. It can end at GOLD WITH CAVEATS on one grader's grade the main thread
cannot refute.

## D-02 — Method: the last run's, with every grader on Opus at high effort

- **Status:** Accepted (approved by the owner in the plan, 2026-12-04)
- **Date:** 2026-12-04

**Context.** The window is `7b77763..3e71521`: 5 commits, 71 files, 17 of them under `src/`,
ADR-0105 to ADR-0107. The session running this audit wrote none of it. Written before a gate is
run or a grader is started.

**Decision.** Reuse the last run's D-02, with these changes:

- **Every grader runs on Opus at high effort.** `code-reviewer` and `security-reviewer` default
  to Sonnet, so each call sets the model and the effort.
- **Sonnet at medium effort only for mechanical sweeps:** checking that each cited `path:line`
  says what the grade claims, and counting operations and documented responses in the spec. A
  sweep grades nothing.
- **No grader writes `.claude/agent-memory/`**; every prompt says so. A grader writes only its
  report, to its named file under `.git/saas-reaudit-2026-12-04/graders/`, where its prompt is
  kept too, as is every gate log and reproduction script.
- **New finding ids are `Q`**, unused by every earlier run: Q1 to Q19 security, Q20 to Q39 fork
  and API, Q40 to Q59 architecture, Q60 to Q79 queue and lifecycle.
- **Lanes**, four graders in parallel, started after `npm ci`:
  - `security-reviewer`: C5 (V3), C6 (V1, V2), S1; Y6 and Y7 as regression reads; the security
    side of the window's auth changes (ADR-0105's sends after commit, the ADR-0098 amendment);
    the P3s carried in #317 and #373; X7 to X10, #238, B-17; categories 1 and 4; a fresh pass.
  - `code-reviewer`, fork and API: C1 by reading, C2, C3 (V5), S2; Y22's rest (#371, ADR-0107,
    ADR-0104), Z22 (#370); the P3s carried in #318 and #374; categories 2, 6, 7 and 11; a fresh
    pass.
  - `code-reviewer`, queue, email, process lifecycle, CI and deployment: X62 first, in both
    processes; #378; X60; Y63, Y65, Y67 and Y64; the P3s carried in #319, #376 and #372;
    ADR-0105, ADR-0070, ADR-0080, ADR-0100; categories 5 and 8; a fresh pass.
  - `architecture-auditor`: C4 (V4); Z40 (#369, ADR-0106, the migration
    `20261202000001-names-unique-per-organization.cjs`); the P3s carried in #320 and #375; the
    registry, ADR-0001 to ADR-0107; the rules files against the code; categories 3, 9 and 10; a
    fresh pass.
  - C1 is graded by the fork run on four clones.
- Each grader is told what a finding claimed, never what its fix does, with the claim text in
  the prompt rather than an id alone (the last run's Discovered entry), and to ignore status
  text: `docs/internal/`, the audit paragraph, PR and issue bodies, git history and its own
  memory. An ADR is read as a claim after the findings are graded from the code. Graders run no
  code. The main thread runs every gate and reproduction, checks the lines each grade rests on,
  and originates no grade.
- **What the main thread reads.** The last run's reproduction scripts in
  `.git/saas-reaudit-2026-11-29/` may be reused as method, each read in full before it runs. Nothing
  the window's sessions wrote is read: no transcript, and no `.git/fix-*`, `.git/HANDOFF*`,
  `.git/COMMIT_DRAFT-*`, `.git/PR_BODY-*` or `.git/ISSUE_BODY-*` file. An issue body is read for
  its claim only, never as evidence of what a fix does.
- **Services.** Throwaway containers named `ra04-*` on loopback ports below 49152, apart from the
  owner's stack and from the last run's `ra29-*` containers, which this run leaves running. The
  broker keeps CI's `guest` login and no broker login is exported (the last run's D-04).

**Known exposure, recorded and not prevented.** Every subagent loads the repository's `CLAUDE.md`
and `.claude/rules/`, which describe how several findings were fixed. Each grader is told to read
the rules files as claims, never as evidence, and to report the exposure as a slip.

**Options considered.** Opus at its default effort: rejected, the owner asked for high. Letting
graders run tests to check a ground: rejected, a grader that runs code mixes grading with
reproduction, which D-01 item 8 keeps apart. Reusing the last run's finding ids: rejected, `Z` is
used through Z62.

**Consequences.** Independence is of session and of context; the graders share this session's
model. The run replaces `node_modules` in this checkout, and creates and removes throwaway
containers and scratch clones.

## D-03 — A confirmation is recorded in the audit, not in the frozen register

- **Status:** Accepted (approved by the owner in the plan, 2026-12-04)
- **Date:** 2026-12-04

**Decision.** The last run's D-03 stands: a fix confirmed or refuted is recorded in the dated
audit's § 4, by id and issue number; the register and the dated todos are not touched; a finding
that does not hold, and every new one, becomes a GitHub issue the owner files, drafted to
`.git/ISSUE_BODY-reaudit-1204-*`. Security findings are published like the rest (2026-11-14 run's
D-10). #310 is closed, with the owner's OK, only when D-01 item 4 is met; otherwise it gets a
comment with this run's grade and stays open.

**Consequences.** Whoever asks whether a row was confirmed reads the latest dated audit.

## D-04 — The queue grader keeps X62 open at P3, on the worker

- **Status:** Accepted (it applies D-01 as approved; the main thread decides nothing new)
- **Date:** 2026-12-04

**Context.** Written when the queue grader's report arrived, after the host's first six gates
and before any X62 reproduction was run or the other three graders reported. It graded the two
processes apart and gave one grade, **X62 open-progressed, P3**:

- The API process: **closed, with one edge.** No API path opens a transaction around a send; each
  email the API sends itself is sent after its write commits, or before it (the queue-off
  invite, `InviteUserToOrganization.ts:118-119`), and every fallback goes through
  `run-once-then-send.ts:44-51`. The edge: when a publish reported failed did reach the broker,
  the fallback's dedup insert (`SequelizeMessageIdempotency.ts:47-50`) waits on the worker's
  uncommitted row, holding one HTTP-pool connection for up to the 10 s send bound.
- The worker: **open-unchanged, P3, by design and bounded.** A job still sends inside its
  transaction (`SequelizeMessageIdempotency.ts:43-59`; each handler, e.g.
  `RequestPasswordReset.ts:122-128`), holding one connection and its row locks for up to 10 s
  (`TimeoutEmailSender.ts:15`). The job slots stop the worker's own pool from starving
  (`src/worker.ts:79`). Requests for the same user wait on those locks: `ResetPassword`,
  `ChangePassword`, `ConfirmEmailChange`, a re-invite, a new email-change request.

**Decision.** D-01 items 4 and 8: X62 is closed-confirmed only when its grader grades it closed,
and a grader's grade stands unless a reproduction refutes it. The grade is not closed, so **X62 is
not closed-confirmed** unless the main thread refutes the worker ground by reproduction. The main
thread runs, unchanged, D-01 item 4's runs in both processes, and the grader's worker ground as
the grader describes it: a worker with a 9 s sender running a password-reset job for one user,
`POST /auth/change-password` for that user during the send, then `POST /auth/refresh`, each
timed. It does not regrade the severity, and does not read "by design" as closed.

**Options considered.** Reading the API-process half as the whole of X62, since the last run's
open ground was there and #384 names the API reproduction: rejected, the claim given to the
grader named both processes, as on the last run (its D-05), and narrowing it after the grade is
the main thread grading. Counting a bounded, per-user hold as closed: rejected, that is a
severity reading, and the grader made it, at P3.

**Consequences.** If the worker ground reproduces, a clean GOLD is not restated on this run, and
#310 stays open with this run's grade. D-01 item 4's API-process runs are still run and reported:
they settle the half that moved.

## D-05 — X62: the API process is closed; the grader's worker ground stands

- **Status:** Accepted (it applies D-01 and D-04 as approved)
- **Date:** 2026-12-04

**Context.** D-04 left two sets of runs, on the built evidence commit against the throwaway
database and broker, with a stand-in sender that answers after a fixed delay.

D-01 item 4's API-process runs, twenty verified inviters inviting at once, `DB_POOL_MAX=2`, a 9 s
sender, a profile read timed once a second and `pg_stat_activity` sampled once a second:

| Mode                      | Invites  | Invite latency | Acquire timeouts | Idle in tx, longest | Slowest profile read |
| ------------------------- | -------- | -------------- | ---------------- | ------------------- | -------------------- |
| queue off (the default)   | 20 × 201 | 9.08 to 9.18 s | 0                | 0 s, 21 samples     | 62 ms                |
| broker stopped after boot | 20 × 201 | 9.12 to 9.21 s | 0                | 0 s, 21 samples     | 76 ms                |

With the broker stopped, every publish was refused at once and the API sent all twenty invites
itself; no worker ran. The last run measured four to six 500s and a profile read of 60 to 71 s.

D-01 item 4's worker runs, the jobs queued before the worker started (each run also held one
password-reset job, from the script's `seq 1 0`, which counts down on macOS):

| Pool | Sender | Prefetch | Jobs                          | Emails owed, answered | Last at | Into retry | Longest idle in tx |
| ---- | ------ | -------- | ----------------------------- | --------------------- | ------- | ---------- | ------------------ |
| 5    | 3 s    | default  | 12 verification, 1 reset      | 12 of 12 (13 sent)    | 10.4 s  | 0          | 2.8 s              |
| 2    | 3 s    | default  | 12 verification, 1 reset      | 12 of 12              | 19.3 s  | 0          | 2.9 s              |
| 1    | 9 s    | default  | 12 verification, 1 reset      | 12 of 12              | 109.4 s | 0          | 9.0 s              |
| 1    | 9 s    | 12       | 15, three on each email queue | 12 of 12              | 109.4 s | 0          | 8.9 s              |

No connection was idle in a transaction longer than one send, and none waited on a lock.

The queue grader's worker ground (D-04): a worker with a 9 s sender running a password-reset job
for one user; during its send, `POST /auth/change-password` for that user, and 300 ms later
`POST /auth/refresh` from a second session, each timed. Two variants, each run twice:

| Variant                                      | Change-password      | Refresh (revoked by the change) |
| -------------------------------------------- | -------------------- | ------------------------------- |
| control, no job in flight                    | 200 to 241 ms, 200   | 12 to 15 ms, 401                |
| the user's first reset link (no prior row)   | 200 to 204 ms, 200   | 13 to 15 ms, 401                |
| a reset link already live (the precondition) | 8896 to 8921 ms, 200 | 8595 to 8622 ms, 401            |

The first loaded variant did not set the grader's precondition: the job locks the user's live
reset rows, and a first reset has none. With one live, the change waited for the job's send and
the refresh queued behind it.

**Decision.** The API-process half reproduces closed, against every bar D-01 item 4 sets for it,
and the worker runs meet D-01 item 4's worker bars. The grader's open ground in the worker is not
refuted: it reproduces. Under D-01 items 4 and 8 and D-04, **X62 is not closed-confirmed**; it
stays open-progressed at the grader's P3, and #310 stays open with this run's grade. A clean GOLD
is not restated on this run.

**Options considered.** Counting D-01 item 4's runs alone, all of which pass: rejected, item 4
requires the grader's grade as well, and item 8 lets only a reproduction refute it. Reporting the
first loaded variant as a refutation: rejected, it did not set the ground's precondition.

**Consequences.** The verdict can be no better than GOLD WITH CAVEATS, X62 named as what blocks,
on its worker half only. What holds is a per-user wait of up to one send (10 s at most), not a
pool starvation.

## D-06 — `contract:local:gate` fails with Redis integration on, and passes as CI runs it

- **Status:** Accepted (the owner's reading, 2026-12-04; see the end of the Decision)
- **Date:** 2026-12-04

**Context.** Written when the first host run of `npm run contract:local:gate` came back, before
the gate was read against anything. On the evidence commit, Node 24.23.0, against the throwaway
services, with this run's env file (laid out like CI's integration job, `ENABLE_REDIS_INTEGRATION`
set): **exit 1**. Schemathesis 4.4.4, `gate` profile, seed 42: 1513 cases, 2 failures, both
"API rejected schema-compliant request" with **429 "Too many incorrect passwords"** on
`POST /auth/change-password` and `POST /auth/change-email`. The per-user counter of wrong current
passwords (`auth:credential-attempts:<userId>`, 5 in 15 minutes) counted the generated bodies;
the gate expects 2xx, 400, 401, 403 or 404 there.

CI's `contract_local` job does not set `ENABLE_REDIS_INTEGRATION`. Rerun unchanged with it unset,
as CI runs it: **exit 0**, 1546 cases, all passed, the two known warnings. CI's push run on
`3e71521` passed the job too.

**Decision.** The main thread takes none. `contract:local:gate` is not one of ADR-001's six
commands, so criterion 2 is not touched; D-01 item 1 still sends a gate failure with a reproduced
cause to the owner, with both sets of numbers. Whether the gate's failure with Redis connected,
as in every deployed environment, is a finding is the fork and API grader's to say, and the claim
is sent to it as a claim.

**Options considered.** Reporting only the CI-like rerun: rejected, it hides a run as it was.
Reporting the first run as a repository defect: that is the main thread grading.

The owner chose on 2026-12-04: **the gate is reported as CI runs it, exit 0**; the first run is
recorded as the reproduction of **Q25** (open-unchanged, P3, fork and API grader), which is filed
and named in the verdict. The reading was made after the result, and the audit says so.

**Consequences.** The audit reports both runs of this gate, the CI-shaped one as the gate's
result.

## D-07 — The first Linux `npm test` lost two Jest workers to the memory limit

- **Status:** Accepted (the owner's reading, 2026-12-04; see the end of the Decision)
- **Date:** 2026-12-04

**Context.** Written when the Linux container run came back. In a `node:24-bookworm` container
laid out like CI's integration job, Node 24.23.0 after `npm ci` (exit 0), five of ADR-001's six
commands exited 0. `npm test` ran three times, as D-01 item 9 asks after a failure:

| Run | Exit | Unit                                             | Integration |
| --- | ---- | ------------------------------------------------ | ----------- |
| 1   | 1    | 1989 passed, 1 skipped; 2 suites "failed to run" | not run     |
| 2   | 0    | 2027 passed, 1 skipped                           | 429 passed  |
| 3   | 0    | 2027 passed, 1 skipped                           | 429 passed  |

In run 1, `GenerateDummyMetricLogsHandler.test.ts` and
`feature-boundaries.apperror-and-forms.lint.test.ts` each lost their Jest worker to SIGKILL; no
assertion failed. The Docker VM's kernel log holds two out-of-memory kills of processes of 1.3 and
1.4 GB, the newest it records; its clock drifts from the host's, so they are not placed to the
minute, and nothing else in the VM ran Jest. The VM has about 6 GB, shared with the owner's five
containers, the last run's three `ra29-*` and this run's own. The host's `npm test` exited 0 on
its first run. This is the kill #372 records; the queue grader graded #372 open-unchanged, P3, and
named causes in the repository's control (`--maxWorkers=75%`, no per-worker memory limit).

**Decision.** The main thread takes none. D-01 answers it twice: item 9 ("a failure seen once is
recorded … a kill seen once is recorded against [#372], not filed again") and item 1 ("a failure
on either fails it, unless the main thread reproduces a cause outside the repository's code; the
reading then goes to the owner"). As on the last run (its D-07), the main thread does not choose
between them in sight of the result; it puts both to the owner, with D-06, before the verdict is
written.

**Options considered.** Counting run 1 as a failure of criterion 2 outright, or dropping it as
noise: either is the main thread reading the rule after the result. Rerunning until three pass in
a row: rejected, it measures luck.

The owner chose on 2026-12-04, with D-06: **criterion 2 passes**, judged on runs 2 and 3, the
host run and CI; run 1 is recorded with its cause against #372 (item 9). This is the reading the
owner gave on the last run. It was made after the result, and the audit says so.

**Consequences.** Every other run of every command, on both machines, is green, and CI's push run
on `3e71521` is green in every workflow.

## D-08 — Two scorecard items move, each on a grader's grade with its ground reproduced

- **Status:** Accepted (it applies D-01 item 10 as approved)
- **Date:** 2026-12-04

**Context.** The 65-item scorecard read 49 / 12 / 4 on 2026-11-29. D-01 item 10: an item moves only
on new evidence, a grader's grade on its driver or a new finding, reproduced where it can be run.
Each grader graded every item of its categories; two moved, every other kept its grade with no new
evidence.

**Decision.**

- **4. Brute-force protection on auth: Pass to Partial**, on Q1, a new P2 (security grader): the
  login lockout checks the count, runs bcrypt, then records the failure, so parallel guesses read
  the same count. Reproduced: thirty concurrent wrong-password logins for one account answered
  thirty 401s, where thirty sequential ones answered five 401s and then 429.
- **3. Multi-tenancy readiness: Partial to Pass**, on Z40 closed (architecture grader, its move
  made conditional on the reproduction). Reproduced: a member of two organizations created the same
  metric and category names in each (201), and the same name twice in one organization, in any
  case, answered 409.

The total stays 49 / 12 / 4. Category 4 is 81% (5 / 3 / 0) and category 3 is 80% (3 / 2 / 0).

**Options considered.** Moving input sanitization or category 3 on Q40 (a 300-character category
name answers 500, reproduced): no grader moved an item on it, and the main thread moves none.

**Consequences.** Every category ADR-001 gates is at 80% or more: 1 at 83%, 4 at 81%, 6 and 7 at
100%, 8 and 11 at 92%.
