# SaaS re-audit, dated run of 2026-12-16 — Decisions Log

`D-NN` entries scoped to this kit. ADR numbers without four digits (ADR-001, ADR-002, ADR-008,
ADR-012) refer to `docs/internal/audits/saas-readiness/decisions.md`, not the global registry.
"The last run" is `audit-2026-12-04.md` and its kit, `saas-reaudit-2026-12-04`. Register ids
(`B-NN`) are rows of the frozen `docs/internal/initiatives/backend-debt-register/register.md`.

---

## D-01 — The verdict rule, fixed before the evidence

- **Status:** Accepted (approved by the owner in the plan, 2026-12-16)
- **Date:** 2026-12-16

**Context.** The last run put the base at GOLD WITH CAVEATS: ADR-001 passes, and of its nine GOLD
conditions eight hold closed. X62 (#310) stayed open-progressed at P3 on the worker: with a reset
link live, a reset job sending for 9 s held a password change for that user to 8.9 s and a refresh
behind it to 8.6 s, against 0.2 s with no job in flight (its D-05). Its API-process half
reproduced closed. The run also found three P2s, each reproduced: Q1 (#386), Z1 (#387) and Q40
(#388). All four are recorded fixed in the window; no dated run has seen the fixes. #415 records
a lock-order cycle read from the code and never reproduced. Written before a gate is run or a
grader is started.

**Decision.**

1. **ADR-001** is evaluated criterion by criterion. Its six commands run on Node 24 after a clean
   `npm ci`, on the macOS host and in a `node:24-bookworm` container laid out like CI's
   integration job, with the other CI gates reported beside them. Green on both: criterion 2
   passes. A failure on either fails it, unless the main thread reproduces a cause outside the
   repository's code; the reading then goes to the owner with both sets of numbers, and the main
   thread does not decide it.
2. **Outcomes, in this order:**
   1. any ADR-001 criterion fails: **NOT FORK-READY**, naming the criterion, and no GOLD label;
   2. ADR-001 passes, every GOLD condition is closed-confirmed and no P1 stands unrefuted:
      **GOLD**, naming every open P2 and P3;
   3. otherwise: **GOLD WITH CAVEATS**, naming what blocks.
3. **The GOLD conditions are nine:** C1 to C6, S1 and S2, each a regression read against the
   routes ADR-012 names (C1 by the fork run), and **X62**. X60, closed-confirmed by the last three
   runs, is a regression read: found open again, it becomes a tenth condition. A caveat graded
   open-progressed on its whole purpose with every named route closed counts as closed, as
   ADR-012 reads.
4. **X62 is closed-confirmed only when** the queue grader, told the claim and not the fix, grades
   it closed **and** the main thread reproduces it closed in both processes. Either half missing
   means open, and #310 stays open with this run's grade. The claim: an email job, in either
   process that can run one, holds a pooled database connection, or the user's rows, while it
   waits on the mail provider, so slow sends starve requests and jobs that need none, and requests
   for that user wait on the send.
   - **The worker, the lock case** (the last run's § 9): a reset link already live for the user,
     a reset job sending for 9 s; during the send, `POST /auth/change-password` for that user, and
     300 ms later `POST /auth/refresh` from a second session, each timed; three runs, and a
     control with no job in flight. Closed means: every password change answers 200 in under 2 s;
     every refresh answers as in the control (401, its session revoked by the change) in under
     2 s; and the job's email is still sent.
   - **The worker, the pool runs:** pool 5 with a 3 s sender, pool 2 with 3 s, pool 1 with 9 s,
     each with twelve verification jobs queued before the worker starts; and pool 1, a 9 s sender,
     jobs on every email queue at once and `RABBITMQ_PREFETCH=12`. Closed means: no job fails into
     retry on the acquire timeout, every email owed is answered, and no connection sits
     `idle in transaction` for longer than 1 s in any sample.
   - **The API process:** twenty verified inviters, each in an organization of their own,
     inviting at once, `DB_POOL_MAX=2`, a stand-in sender answering after 9 s; once with the
     queue off (the default) and once with the broker stopped after boot; a profile read timed
     once a second alongside, and `pg_stat_activity` sampled once a second. Closed means: no
     invite answers 500; no `SequelizeConnectionAcquireTimeoutError` in the log; no connection is
     `idle in transaction` for longer than 1 s in any sample; the slowest profile read is under
     2 s.
5. **Q1, Z1 and Q40** are owed P2s, each graded and reproduced, and are not GOLD conditions. Each is
   closed-confirmed only when its grader, told the claim and not the fix, grades it closed **and**
   its reproduction meets the bar:
   - **Q1** (the claim: parallel wrong-password logins read the same count, so the lockout can be
     raced): thirty concurrent wrong-password logins for one fresh account, three trials, beside a
     sequential control. Closed means: at most five answer 401 in each trial, and the rest 429
     with `Retry-After`.
   - **Z1** (the claim: a login, or a session's use, that commits during a password change keeps
     a session the change should have ended): twenty trials of a login with the old password, and
     twenty of a refresh-token rotation, each racing a password change for the same user. Closed
     means: in none of the forty trials does a session opened or rotated with the old password
     still refresh once the change has committed.
   - **Q40** (the claim: a category name over 255 characters answers 500, and a whitespace-only
     name is stored): create and update with a 300-character name, and with a name of three
     spaces. Closed means: each answers 400, and a 255-character name is still accepted.
     One not confirmed keeps its issue open, with this run's grade.
6. **A new finding:** a P0 fails ADR-001. A P1 the main thread reproduces, or cannot refute by
   reproduction, blocks GOLD and is named in the verdict; a P1 whose ground a reproduction
   refutes is recorded with the reproduction and the grader's severity, and does not block. P2
   and P3 findings are filed and named in the verdict, and do not gate.
7. **#415** (the claim: `ConfirmEmailChange` and a reset or verification job take the user row
   and that user's token rows in opposite orders, so one can be aborted with `40P01`) is graded by
   the queue grader and reproduced by its own steps: a job's transaction holding the user's token
   rows, `ConfirmEmailChange` for the same user up to its token step in a second, then the job's
   insert; ten attempts with a reset job and ten with a verification job, `pg_locks` sampled.
   - **Reproduced:** `40P01` on either side in any attempt. It then stands at its grader's
     severity, under item 6.
   - **Ruled out:** both transactions are seen holding their first locks in every attempt, and no
     attempt deadlocks.
   - **Neither:** the interleaving cannot be set from outside the code; #415 is listed as not
     graded by reproduction, with the reason, and carries its grader's grade alone.
8. **The owed items** are graded and reported, and are not conditions: Z20, Z21, Z23 to Z26
   (#374); Z2, Z3 and Y11 (#373); every issue closed in the window. One found not to hold gets a
   new issue at its grader's severity; the run reopens no closed issue.
9. **#417.** Answered by the owner before the run ends: graded as a decision, by whether the code
   matches the answer, not as a finding. Unanswered: the fail-open of `REDIS_REQUIRED=false` is
   reported as a decision waiting on the owner, and no finding is filed on it.
10. **Who grades.** A grader's grade stands unless the main thread refutes it with a reproduction;
    a different reading of the code is not a refutation. The main thread originates no grade on a
    fix, a caveat or a scorecard item, and regrades no severity. Only closed-confirmed counts.
11. **The test gate.** Green on the first run is green. A failure is run twice more; a failure
    seen twice is a failure, and one seen once is recorded and gets a flake issue. #372 (a Jest
    worker killed for memory in a 6 GB Docker VM) closed in the window: a kill of that kind is
    recorded as evidence for the queue grader's grade of #372, and, if it fails a Linux run, goes
    to the owner under item 1.
12. **The scorecard.** An item moves only on new evidence: a grader's grade on its driver, or a
    new finding, reproduced where it can be run.

**Options considered.** Keeping the last run's X62 test as it was, the pool and API runs only:
rejected, those passed on the last run while the lock case held X62 open, and #418 names the lock
case. A latency bar for the lock case relative to the last run's 8.9 s ("faster than before"):
rejected, a send either holds the user's rows or it does not, and a relative bar would bend to the
numbers; 2 s is ten times the control and a fifth of one send. Making Q1, Z1 or Q40 a GOLD
condition: rejected, they are P2s and item 6 does not gate on a P2; the rule would change after
they were found. Treating #417's fail-open as a finding while the owner has it open as a decision:
rejected, the issue names this run and asks that it be graded as a decision.

**Consequences.** The run can restate GOLD only if ADR-001 passes, X62 closes in both processes
and in the lock case, and no new P1 stands. It can end at GOLD WITH CAVEATS on one grader's grade
the main thread cannot refute.

## D-02 — Method: the last run's, with every grader on Opus at high effort

- **Status:** Accepted (approved by the owner in the plan, 2026-12-16)
- **Date:** 2026-12-16

**Context.** The window is `3e71521..26c175d`: 16 commits, 316 files, 123 of them under `src/`,
ADR-0108 to ADR-0118. The session running this audit wrote none of it. Written before a gate is
run or a grader is started.

**Decision.** Reuse the last run's D-02, with these changes:

- **Every grader runs on Opus at high effort.** `code-reviewer` and `security-reviewer` default
  to Sonnet, so each call sets the model and the effort.
- **Sonnet at medium effort only for mechanical sweeps:** checking that each cited `path:line`
  says what the grade claims, and counting operations and documented responses in the spec. A
  sweep grades nothing.
- **No grader writes `.claude/agent-memory/`**, or any memory file; every prompt says so. A grader
  writes only its report, to its named file under `.git/saas-reaudit-2026-12-16/graders/`, where
  its prompt is kept too, as is every gate log and reproduction script.
- **New finding ids are `K`**, unused by every earlier run: K1 to K19 security, K20 to K39 fork and
  API, K40 to K59 architecture, K60 to K79 queue and lifecycle.
- **Lanes**, four graders in parallel, started after `npm ci`:
  - `security-reviewer`: C5, C6, S1; **Q1 (#386) and Z1 (#387)**; Y6 and Y7 as regression reads;
    the P3s of #317 and #373 (Z2, Z3 and Y11's rest named by #418; Y1 to Y5, Y8 to Y10, Y12, the
    X1 and X13 residues; Q2 to Q6); X7 to X10, #238, B-17; ADR-0109, ADR-0111, ADR-0116 and
    ADR-0117 as claims; categories 1 and 4; a fresh pass.
  - `code-reviewer`, fork and API: C1 by reading, C2, C3, S2; the P3s of #318 and #374 (Z20, Z21
    and Z23 to Z26 named by #418; Y21, Y23, Y24, B-52, `.github/labels.json`; Q20 to Q25); W7
    (#404); ADR-0112 and ADR-0118; categories 2, 6, 7 and 11; a fresh pass.
  - `code-reviewer`, queue, email, process lifecycle, CI and deployment: **X62 first, in both
    processes and the lock case**; **#415**; #378; X60; the P3s of #319 (Y63, Y65, Y67 and the
    rest); #372; Q60 to Q64; #417 under D-01 item 9; ADR-0108, ADR-0113 and ADR-0114; categories
    5 and 8; a fresh pass.
  - `architecture-auditor`: C4; **Q40 (#388)**; the P3s of #320 and Q41 to Q48; ADR-0110 and
    ADR-0115; the registry, ADR-0001 to ADR-0118; the rules files against the code; categories 3,
    9 and 10; a fresh pass.
  - C1 is graded by the fork run on four clones.
- Each grader is told what a finding claimed, never what its fix does, with the claim text in the
  prompt, taken from the dated audit that raised it or the issue's "what happened"; never from a
  PR body, a fix commit or an ADR. Each is told to ignore status text: `docs/internal/`, the audit
  paragraph of `CLAUDE.md`, PR and issue bodies, git history and its own memory. An ADR is read as
  a claim after the findings are graded from the code. Graders run no code. The main thread runs
  every gate and reproduction, checks the lines each grade rests on, and originates no grade.
- **What the main thread reads.** The last run's prompts and scripts in
  `.git/saas-reaudit-2026-12-04/` are reused as method, each script read in full before it runs.
  Nothing the window's sessions wrote is read: no transcript, and no `.git/fix-*`, `.git/HANDOFF*`,
  `.git/COMMIT_DRAFT-*`, `.git/PR_BODY-*` or `.git/ISSUE_BODY-*` file. An issue body is read for
  its claim only, never as evidence of what a fix does.
- **Runtime.** `.git/tools/env.sh` is sourced for the test database and Redis settings; the newest
  official Node 24 build (v24.24.0 on 2026-12-16), checked against its `SHASUMS256.txt`, is put
  first on `PATH`, since `env.sh` names 24.22.1.
- **Services.** Throwaway `postgres:18`, `redis:7-alpine` and `rabbitmq:3.13-management-alpine`,
  CI's images, named `ra16-*`, on loopback ports 55432, 56379 and 55672/55673; Redis runs with
  `--requirepass` from `env.sh`; the broker keeps CI's `guest` login. They are apart from the
  owner's stack and from the `ra29-*` containers, which this run leaves running, and are removed
  at the end.
- **Where gates run.** In a fresh `git clone --no-local` of `26c175d` outside the repository:
  `src/config/loadEnv.ts` reads `.env.test` and `.env` from the working directory for every unset
  key, and the clone holds only the two `.example` files. The unit project runs first, then
  integration alone with `ENABLE_REDIS_INTEGRATION=true`. `contract:local:gate` runs with Redis
  integration on and again as CI runs it, both reported (the last run's D-06). A Jest worker
  killed for memory is read under D-01 items 1 and 11 (the last run's D-07).

**Known exposure, recorded and not prevented.** Every subagent loads the repository's `CLAUDE.md`
and `.claude/rules/`, which describe how several findings were fixed; the audit paragraph names
X62's worker half as the next step. Each grader is told to read them as claims, never as
evidence, and to report the exposure as a slip.

**Options considered.** Opus at its default effort: rejected, the owner asked for high. Letting
graders run tests to check a ground: rejected, a grader that runs code mixes grading with
reproduction, which D-01 item 10 keeps apart. Running on the Node build `env.sh` names: rejected,
every earlier run used the newest official Node 24, and ADR-001's criterion is "on Node 24", which
the newest build meets as well as any. Reusing `Q` ids: rejected, `Q` is used through Q64.

**Consequences.** Independence is of session and of context; the graders share this session's
model. The run creates and removes throwaway containers and scratch clones, and leaves
`node_modules` in the owner's checkout alone.

## D-03 — A confirmation is recorded in the audit, not in the frozen register

- **Status:** Accepted (approved by the owner in the plan, 2026-12-16)
- **Date:** 2026-12-16

**Decision.** The last run's D-03 stands: a fix confirmed or refuted is recorded in the dated
audit's § 4, by id and issue number; the register and the dated todos are not touched; a finding
that does not hold, and every new one, becomes a GitHub issue the owner files, drafted to
`.git/ISSUE_BODY-reaudit-1216-*` with labels by the register's D-01 and D-12. Security findings
are published like the rest (the 2026-11-14 run's D-10). #310, #386, #387 and #388 are each
closed, with the owner's OK and a comment citing the audit, only when D-01 confirms it; otherwise
each gets a comment with this run's grade and stays open. #415 gets a comment with its result.

**Consequences.** Whoever asks whether a row was confirmed reads the latest dated audit.

## D-04 — Q40: its grader keeps it open at P3, so it is not closed-confirmed

- **Status:** Accepted (it applies D-01 as approved; the main thread decides nothing new)
- **Date:** 2026-12-16

**Context.** Written when the architecture grader's report arrived, before any reproduction ran.
It graded **Q40 open-progressed, P3**: on HTTP the request schema now applies the domain's name
rule, trimming and then requiring 1 to 64 code points (`zod-rules.ts:142-172`,
`metric-constraints.ts:23-26`), so a 300-character name and a whitespace-only name should each
answer 400; but category writes still skip the entity (`CreateCategory`, `UpdateCategory`), so the
entity's colour and icon rules are not applied on HTTP. D-01 item 5's bar for Q40 also says "a
255-character name is still accepted". That clause assumed the column's 255 was the rule; the
grader reads the rule as 64, under which a 255-character name answers 400.

**Decision.** D-01 items 5 and 10: Q40 is closed-confirmed only when its grader grades it closed.
The grade is open-progressed, so **Q40 is not closed-confirmed**, whatever the reproduction shows,
and #388 stays open with this run's grade. The reproduction still runs, unchanged, with 64- and
65-character names added as evidence of the boundary; it settles only the half of the claim that
moved. The 255-character clause is not read either way: it cannot change Q40's outcome, so it is
recorded here and not put to the owner.

**Options considered.** Reading the bar's 255 clause as "the boundary the domain sets is accepted",
which a 64-character name would test: rejected as the main thread rewriting a bar after the grade.
Counting the HTTP half alone as closed: rejected, the claim given to the grader included "category
writes skip the entity", and narrowing it after the grade is the main thread grading.

**Consequences.** #388 gets a comment with this run's grade rather than a closing one. What remains
is the entity bypass at P3, not a 500.

## D-05 — The queue grader keeps X62 open at P3, on the worker's job slots

- **Status:** Accepted (it applies D-01 as approved; the main thread decides nothing new)
- **Date:** 2026-12-16

**Context.** Written when the queue grader's report arrived, after the host's first thirteen gates
and before any X62 reproduction ran. It graded the two processes apart and gave one grade,
**X62 open-progressed, P3**:

- The API process: **closed.** Every email it sends itself, queue off or after a failed publish,
  is sent after its transaction commits or with none open.
- The worker: **open-progressed, P3.** A job's writes and its dedup record commit before the send,
  which holds no connection and no row lock (`SequelizeMessageIdempotency.ts:118-152`,
  `run-once-then-send.ts:55-57`). What still holds: a job keeps its consumer slot through the send
  (`RabbitMQConsumer.ts:259-266`), and the worker has `DB_POOL_MAX` slots for every queue
  (`worker.ts:79`, `JobSlots.ts:8-72`), so slow sends hold up jobs that need no email, the
  dummy-log job included (filed by the grader as K60, P3). The grader adds that the main thread
  "may judge that residual a deliberate design rather than X62".

**Decision.** D-01 items 4 and 10: X62 is closed-confirmed only when its grader grades it closed,
and a grade stands unless a reproduction refutes it. The grade is not closed, so **X62 is not
closed-confirmed** unless the main thread refutes K60's ground by reproduction. The claim given to
the grader named "jobs that need no email", so K60 is inside it. The main thread runs, unchanged,
D-01 item 4's lock case, pool runs and API-process runs, and K60's ground as the grader describes
it: a worker with `DB_POOL_MAX=2` and a 9 s sender, two reset jobs, then one dummy-log job, its
start timed. It does not read "a deliberate design" as closed: that is a reading of scope and
severity, and the grader made it, at P3.

**Options considered.** Narrowing X62 to the connection and row-lock mechanism, which the grader
finds closed in both processes: rejected, the claim was written before the grade and named jobs
that need no email; narrowing it now is the main thread grading, as the last run's D-04 refused for
the same reason. Treating K60 as a new finding and X62 as closed: the same narrowing, by another
name.

**Consequences.** If K60's ground reproduces, a clean GOLD is not restated on this run, and #310
stays open with this run's grade. The lock case still runs: it settles the half that #418 names.

## D-06 — `contract:local:gate`: exit 0 as CI runs it; with Redis on, Q25's two 429s again

- **Status:** Accepted (it applies D-02 as approved; the main thread decides nothing new)
- **Date:** 2026-12-16

**Context.** The first two runs were void: the host's Python 3.9.6 cannot install the pinned
`hypothesis==6.165.9`, so the venv held no Schemathesis (checklist, Discovered). Rerun on a
Python 3.12 venv, Schemathesis 4.4.4 with the pinned Hypothesis set, `gate` profile, seed 42, on
the evidence commit: with this run's env (Redis integration on, as CI's integration job) **exit 1**,
1531 cases, 2 failures, both "API rejected schema-compliant request" with 429 "Too many incorrect
passwords" on `POST /auth/change-password` and `POST /auth/change-email`; with
`ENABLE_REDIS_INTEGRATION` unset, as CI's `contract_local` job runs it, **exit 0**, 1565 cases, all
passed, the two known warnings.

**Decision.** D-02 says both runs are reported as the last run's D-06 reported them, which the owner
approved in this plan: the gate's result is the CI-shaped run, **exit 0**; the Redis-on run is the
reproduction of **Q25**, which the fork and API grader graded open-unchanged, P3, before either run.
`contract:local:gate` is not one of ADR-001's six commands, so criterion 2 is not touched.

**Options considered.** Putting the reading to the owner again: not needed, the rule was approved
before the result, unlike on the last run, where it was made after. Reporting only the CI-shaped
run: rejected, it hides a run as it was.

**Consequences.** Q25 stands, reproduced, at P3.

## D-07 — #415 reproduces: the job's transaction deadlocks in 20 of 20 attempts

- **Status:** Accepted (it applies D-01 item 7 as approved)
- **Date:** 2026-12-16

**Context.** The queue grader graded #415 open-unchanged, P3, with a statement-by-statement trace,
which the main thread checked against `ConfirmEmailChange.ts:48-73`,
`PasswordResetTokenRepositorySequelize.ts:55-70` and `UserRepositorySequelize.ts:110-118`.
`repro/i415.sh` replays it in two psql sessions on the repro database: the job's session spends
the user's live tokens, the confirmation's session 0.5 s later updates the user's email (a unique
column, so `FOR UPDATE`), then the job inserts its token (whose foreign key needs `FOR KEY SHARE`
on the user) and the confirmation spends the same tokens. Ten attempts with reset tokens, ten with
verification tokens: **20 of 20 ended in `40P01`**, each time in the job's session, while the
confirmation committed; `pg_locks` showed a waiter in every attempt.

**Decision.** D-01 item 7: `40P01` in any attempt is reproduced. **#415 is reproduced** and stands
at its grader's severity, P3, under item 6: filed and named, not gating. The run replays the
statements the code issues rather than driving the two HTTP and queue paths; that is recorded, and
it is the interleaving #415's own steps describe.

**Consequences.** A token job that loses is retried by the worker (the grader's reading); a
confirmation that loses would answer 500. #415 gets a comment with the reproduction.

## D-08 — X62: the lock case and both processes reproduce closed; the grader's K60 ground stands

- **Status:** Accepted (it applies D-01 and D-05 as approved)
- **Date:** 2026-12-16

**Context.** D-05 left four sets of runs, on the built evidence commit against the throwaway
database and broker, with the mail stand-in answering after a fixed delay.

The lock case (the last run's § 9), three runs, each with a control:

| Variant                            | Change-password    | Refresh (revoked by the change) | Reset email sent |
| ---------------------------------- | ------------------ | ------------------------------- | ---------------- |
| control, no job in flight          | 325 to 345 ms, 200 | 12 to 18 ms, 401                |                  |
| a live reset link, a 9 s send held | 325 to 336 ms, 200 | 13 to 16 ms, 401                | yes, at 9.0 s    |

In each loaded run the send was in flight at the stand-in 55 to 58 ms after the request, no
connection was idle in a transaction then, and no client waited on a lock 150 ms into the change.

The pool runs, the jobs queued before the worker started:

| Pool | Sender | Prefetch | Jobs                          | Emails owed, answered | Last at | Into retry | Longest idle in tx |
| ---- | ------ | -------- | ----------------------------- | --------------------- | ------- | ---------- | ------------------ |
| 5    | 3 s    | default  | 12 verification               | 12 of 12              | 11.5 s  | 0          | 0 s                |
| 2    | 3 s    | default  | 12 verification               | 12 of 12              | 21.3 s  | 0          | 0 s                |
| 1    | 9 s    | default  | 12 verification               | 12 of 12              | 110.2 s | 0          | 0 s                |
| 1    | 9 s    | 12       | 15, three on each email queue | 12 of 12              | 110.3 s | 0          | 0 s                |

The API process, twenty invites at once, `DB_POOL_MAX=2`, a 9 s sender:

| Mode                      | Invites  | Invite latency | Acquire timeouts | Idle in tx, longest | Slowest profile read |
| ------------------------- | -------- | -------------- | ---------------- | ------------------- | -------------------- |
| queue off (the default)   | 20 × 201 | 9.10 to 9.21 s | 0                | 0 s, 20 samples     | 74 ms                |
| broker stopped after boot | 20 × 201 | 9.15 to 9.26 s | 0                | 0 s, 20 samples     | 92 ms                |

K60, the grader's ground (D-05): a worker with `DB_POOL_MAX=2`, two reset sends in flight, then a
dummy-log job; three runs, each with a control in which the sends had been answered:

| Variant                     | Dummy-log job's first rows after it was queued |
| --------------------------- | ---------------------------------------------- |
| control, no send in flight  | 187 to 210 ms                                  |
| two 9 s sends holding slots | 9063 to 9195 ms                                |

**Decision.** The lock case, the pool runs and the API process each meet every bar D-01 item 4
sets: no job or request holds a connection or the user's rows for a send. The grader's open ground
is not refuted: it reproduces. A job that needs no email waits for a send to end, because the send
keeps its slot. Under D-01 items 4 and 10 and D-05, **X62 is not closed-confirmed**; it stays
open-progressed at the grader's P3, and #310 stays open with this run's grade. A clean GOLD is not
restated on this run.

**Options considered.** Counting D-01 item 4's runs alone, all of which pass: rejected, item 4
requires the grader's grade as well, and item 10 lets only a reproduction refute it. Reading the
pool runs' 110 s as K60's reproduction: rejected, with one slot it cannot tell a slot held for a
send from one held for a connection; K60's own run does.

**Consequences.** The verdict can be no better than GOLD WITH CAVEATS, X62 named as what blocks, on
its worker's slots only. What holds is that slow sends throttle the worker's other jobs, up to one
send (10 s at most) per slot; it costs latency, not data, and no request waits on it.

## D-09 — Q1 and Z1 are closed-confirmed; Q40's HTTP half reproduces closed

- **Status:** Accepted (it applies D-01 item 5 and D-04 as approved)
- **Date:** 2026-12-16

**Context.** The security grader graded Q1 and Z1 closed; the architecture grader graded Q40
open-progressed, P3 (D-04). Each was reproduced against the built evidence commit, the API with the
queue off, Redis on and rate limiting off, so only the lockout counted.

- **Q1:** three fresh accounts, thirty concurrent wrong-password logins each: **5 × 401 and
  25 × 429 in every trial**, every 429 with `Retry-After: 900`. The sequential control answered
  the same, its first 429 at attempt 6. The last run measured thirty 401s.
- **Z1:** twenty trials of six old-password logins staggered over 400 ms against a password
  change, and twenty of six refresh-token rotations: **in 0 of 20 and 0 of 20** did a session the
  racers opened or rotated still refresh once the change had answered. The last run measured 20 of 20.
- **Q40:** create and update with names of 300, 256, 255 and 65 characters and of three spaces
  each answered **400**; a 64-character name answered 201; nothing answered 500. The first Q40 run
  sent no colour or icon, which the schema requires, so every request was refused for those too:
  void, and rerun with a valid colour and icon (checklist, Discovered).

**Decision.** D-01 item 5: **Q1 and Z1 are closed-confirmed**, each graded closed and meeting its
bar; #386 and #387 are closed, with the owner's OK, with a comment citing the audit. Q40 stays
open-progressed at P3 (D-04): its HTTP half reproduces as the grader read it, and the entity bypass
the grader keeps open is not a thing a request can show. #388 gets a comment with this run's grade.

**Consequences.** Of the four fixes #418 names, two are confirmed. A 409 body in the repro clone
carried a stack; that is `NODE_ENV=development` only (`error.ts:197`), not a finding.

## D-10 — X60, C5 and C6 reproduce as graded; K20 reproduces

- **Status:** Accepted (it applies D-01 items 3, 6 and 10 as approved)
- **Date:** 2026-12-16

**Context.** All four were reproduced against the built evidence commit.

- **X60** (queue grader: closed): SIGTERM to a worker with 5 verification jobs in flight and 25
  more queued. The broker listed 0 consumers one second later. The 5 in-flight jobs finished
  (5 emails), the 25 stayed queued, and the worker exited 0 after 11.5 s.
- **C5** (security grader: routes closed, purpose open-progressed P3 on Q6): the API reported to
  a local Sentry listener with tracing at 1.0. The requests carried an email address in a path and
  a query, a cookie, a bearer token, a forwarded address and a query token and secret, and one
  answered 500. The first run's two database requests answered 400 before reaching the database,
  so it sent no error event; the rerun added two requests that pass validation (checklist,
  Discovered). The result: 10 envelopes, 9 spans and 1 error event, and **0 hits on every one of
  eleven patterns**. The event named the route without its query, carried the database message
  with the value masked (`"[value]"`), no user and no address.
- **C6** (security grader: closed): eighteen starts, in development and in production with
  production-shaped settings, each with a rejected or unreachable Redis, broker or database URL
  holding a password: the password was printed **0 times**. `DB_LOGGING=true` was refused in
  production and in staging. An `http://` database URL passes the parser and fails at connect;
  the line names the host and no variable, and never the URL.
- **K20** (fork and API grader: new, P3): `GET /organizations` with a year-0 cursor answered
  **500**, the predicted defect (`date/time field value out of range`).

**Decision.** D-01 items 3 and 10: X60, C5 and C6 stand at their graders' grades; none is refuted.
C5 counts closed under item 3, since every named route is closed and only its purpose stays open
on Q6, at P3. K20 stands at P3 under item 6 and is filed.

**Consequences.** K20's 500 is also C3's evidence: it went through the error envelope.

## D-11 — S1 closed-confirmed; both new P2s, K3 and K61, reproduce; the P3 grounds run

- **Status:** Accepted (it applies D-01 items 3, 6, 9 and 10 as approved)
- **Date:** 2026-12-17

**Context.** These were reproduced against the built evidence commit, the API in development mode
(`repro/api-repro.mjs`, `repro/k61.sh`).

- **S1** (security: closed): an unknown metric answered 404 three times, and Redis held 7 keys
  before and after.
- **K3** (security: new, P2): a fresh user's access token alone, with no cookie, on
  `POST /auth/switch-org` to the caller's own organization answered **200 with a refresh cookie
  of `Max-Age=2592000`** (30 days). With `ACCESS_TOKEN_TTL_SEC=3`, 4.5 s later the access token
  answered 401. That cookie still refreshed (200, a new access token), and its rotation refreshed
  again; the victim's own login cookie answered 401.
- **K61** (queue: new, P2): rate limiting on, queue off, a Redis of the run's own that was down
  from boot or stopped after a healthy boot, `REDIS_REQUIRED` false and then true. In all four
  runs the fallback line "falling back to in-memory store" was logged **0 times**, and a
  `POST /auth/login` 5 s into the outage answered **500 after 24.5 to 25.5 s**. With Redis down
  from boot, under either setting, the process then **exited 1 through "Unhandled Rejection"**
  about 30 s after start. Stopped after boot with `REDIS_REQUIRED=false`, it stayed up and
  answered every limited request 500. With `true`, it shut down once its retry budget ran out,
  as designed.
- **K20 and K21** (fork and API: new, P3): a year-0 cursor answered **500** on `/organizations`
  and on `/organizations/:id/members`; a six-digit year answered 200. A year-0 date answered
  **500** on `POST /metric-logs`, `GET /metric-logs/stats`, `PUT /metric-settings/:id` and
  `GET /analytics/dashboard`, and 400 on `GET /metric-logs`.
- **P3 grounds, as predicted:** K22 (`count:"0x10"` made 16 dummy metrics), K23
  (`limit=1&limit=2` answered 200), K24 (`include=settings,` answered 200), Q21 (`q=%EF%BB%BF`
  400, `q=%1C` 200), Q40's entity bypass (a colour `"red"` stored as `"red"`; `"  Health  "`
  stored trimmed; 64 code points with an emoji accepted).
- **Regression reads, as graded closed:** Y8 (a `j:{}` cookie answered 401), Y10 (a 313-character
  email answered 400), Y9 (median wrong-password login over 50 each: 100.5 ms for a known address,
  101.5 ms for an unknown one), Z20 (malformed JSON 400, a 2 MB body 413, `charset=latin1` 415,
  each in the envelope).

**Decision.** D-01 item 3: **S1 is closed-confirmed.** Item 6: **K3 and K61 each stand at P2**,
reproduced, so they are named and filed and do not gate; neither is a P1, so neither blocks GOLD.
K20, K21, K22, K23 and K24 stand at P3. Item 9: K61 overlaps #417, which is unanswered. K61 is a
finding because `REDIS_REQUIRED=false` does not degrade as `security.md` says it does, whatever
the owner decides #417's fail-open should be; #417 stays the owner's.

**Consequences.** The security grader moved "brute-force protection" to Pass on Q1's evidence.
K61 is the queue grader's, under category 5, where its scorecard already counted it; no score
moves on the main thread's reading.

## D-12 — A fifth grader for the four owed ids the lane prompts missed

- **Status:** Accepted (it applies D-01 items 8 and 10 and D-02 as approved)
- **Date:** 2026-12-17

**Context.** AC-9 needs every issue closed in the window graded or listed as not graded with the
reason. The issues name N9 and Y68 (#319), Z27 (#374) and B-98 (#317), and none of the four lane
prompts listed them. The main thread originates no grade (D-01 item 10).

**Decision.** One supplementary `code-reviewer` on Opus at high effort, on the same common prompt
(`graders/00-common.md`) and a lane file of its own (`graders/60-supplement.md`). It gets the four
claims in the words of the audits that raised them, writes only its report, and makes no fresh
pass.

**Options considered.** Listing the four as not graded: rejected, a grader can do it in minutes.
Reading them on the main thread: rejected, D-01 item 10.

**Consequences.** The audit's grader table carries five graders, and the record says the
supplement was started after the first four had reported.

**Result (2026-12-17).** The supplement graded N9 open-progressed, P3 (one client still; the walk
is paged, and a metric-log write fans out up to eight walks), **Y68 closed**, Z27 open-progressed,
P3 (the tutorial still lists Z1, Q1 and Q40 as open, `fork-and-rebrand.md:153-155`, which this
run's record rewrites), and **B-98's residue closed**. It wrote no memory file; its slips are in
its report.

## D-13 — The verdict: GOLD WITH CAVEATS, X62's slots named as what blocks

- **Status:** Accepted (it applies D-01 items 1, 2 and 12 as approved)
- **Date:** 2026-12-17

**Context.** All of the evidence is in. ADR-001: no P0; the six commands green on their first run
on the host, in the Linux container and in CI (D-01 item 1, so item 11 needed no rerun and no
reading went to the owner); categories 1, 4, 6, 7, 8 and 11 at 83%, 94%, 100%, 100%, 92% and 92%;
`LICENSE` and `.env.example` present. Of the nine GOLD conditions, C1 to C6, S1 and S2 are closed
(C4 and C5 through item 3), and X60 holds. X62 is open-progressed, P3 (D-08). No P1 was raised.

**Decision.** D-01 item 2's third outcome: **GOLD WITH CAVEATS**, naming X62's worker slots (K60)
as what blocks. The scorecard is the graders' grades, 51 Pass, 10 Partial and 4 Fail; two items
moved, both in category 4 on the security grader's new evidence, and brute-force protection's
ground, Q1, is reproduced (item 12).

**Options considered.** None; the rule decides it.

**Consequences.** The record names K3 and K61 as the open P2 findings, with Y64, X7, #238 and N7.
#310 stays open; #386 and #387 close with a comment, with the owner's OK.
