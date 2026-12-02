# SaaS re-audit, dated run of 2026-11-29 — Decisions Log

`D-NN` entries scoped to this kit. ADR numbers without four digits (ADR-001, ADR-002, ADR-008,
ADR-012) refer to `docs/internal/audits/saas-readiness/decisions.md`, not the global registry.
"The last run" is `audit-2026-11-14.md` and its kit, `saas-reaudit-2026-11-14`. Register ids
(`B-NN`) are rows of the frozen `docs/internal/initiatives/backend-debt-register/register.md`.

---

## D-01 — The verdict rule, fixed before the evidence

- **Status:** Accepted (approved by the owner in the plan, 2026-11-29)
- **Date:** 2026-11-29

**Context.** The last run put the base at NOT FORK-READY: ADR-001 criterion 3 fails on category 1,
at 67%, on Y6 (#308) and Y7 (#309). X62 (#310) stayed open at P3 and is one of the conditions for
a clean GOLD. All three are recorded fixed, as are Y11, Y61, Y62, Y20 and Y22, and no dated run has
seen a fix. The last run's D-01 answered a failed ADR-001 two ways, "not fork-ready" and "GOLD WITH
CAVEATS"; the owner chose the first (its D-08). Written before a gate is run or a grader is started.

**Decision.**

1. **ADR-001** is evaluated criterion by criterion. Its six commands run on Node 24 after a clean
   `npm ci`, on the macOS host and in a `node:24-bookworm` container laid out like CI's
   integration job, with the other CI gates reported beside them. Green on both: criterion 2
   passes. A failure on either fails it, unless the main thread reproduces a cause outside the
   repository's code; the reading then goes to the owner with both sets of numbers, as in the last
   run's D-04, and the main thread does not decide it.
2. **Outcomes, in this order:**
   1. any ADR-001 criterion fails: **NOT FORK-READY**, naming the criterion, and no GOLD label;
   2. ADR-001 passes, every GOLD condition is closed-confirmed and no P1 stands unrefuted:
      **GOLD**, naming every open P2 and P3;
   3. otherwise: **GOLD WITH CAVEATS**, naming what blocks.
3. **The GOLD conditions are nine:** C1 to C6, S1 and S2, each a regression read against the
   routes ADR-012 names (C1 by the fork run), and **X62**. X60, closed-confirmed by the last run,
   is a regression read: found open again, it becomes a tenth condition.
4. **Y6, Y7 and X62 are closed-confirmed only when** their grader, told the claim and not the fix,
   grades them closed **and** the main thread reproduces them closed. Either half missing means
   open, and the issue stays open with this run's grade.
   - **Y6:** on the reset path and on the change path, a refresh cookie issued before the new
     password answers 401 after it, and so does one issued to a second session.
   - **Y7:** no request carrying only a bearer token changes the email or the password, and a
     changed address is not verified until the new address proves it received mail.
   - **X62:** the last run's three runs (twelve verification jobs: pool 5 with a 3 s sender, pool 2
     with 3 s, pool 1 with 9 s), and a fourth with pool 1, a 9 s sender, jobs on every email queue
     at once and `RABBITMQ_PREFETCH=12`. Closed means no job fails into retry on the acquire
     timeout, no connection sits `idle in transaction` waiting on a second, and every email is
     answered.
5. **A new finding:** a P0 fails ADR-001. A P1 the main thread reproduces, or cannot refute by
   reproduction, blocks GOLD and is named in the verdict; a P1 whose ground a reproduction
   refutes is recorded with the reproduction and the grader's severity, and does not block. P2
   and P3 findings are filed and named in the verdict, and do not gate.
6. **The other owed items** (Y11, Y20, Y22, Y61, Y62, #364, #351, every issue closed in the window,
   and Y64) are graded and reported, and are not conditions. One found not to hold gets a new
   issue at its grader's severity; the run reopens no closed issue.
7. **Who grades.** A grader's grade stands unless the main thread refutes it with a reproduction;
   a different reading of the code is not a refutation. The main thread originates no grade on a
   fix, a caveat or a scorecard item, and regrades no severity. Only closed-confirmed counts.
8. **The test gate.** Green on the first run is green. A failure is run twice more; a failure seen
   twice is a failure, and one seen once is recorded and gets a flake issue. No flake issue is
   open today.
9. **The scorecard.** An item moves only on new evidence: a grader's grade on its driver, or a new
   finding, reproduced where it can be run. Category 1 returns to 83% only if Y6 and Y7 both close.

**Options considered.** Making Y6 and Y7 GOLD conditions: rejected, they gate through ADR-001
criterion 3 already, and ADR-012 lets GOLD stand with P2 findings named. Keeping the last run's
outcome sentence unchanged: rejected, it gave two answers to a failed ADR-001 and the owner had to
choose in sight of the result. Letting a reproduction alone close Y6, Y7 or X62: rejected, as for
X60 and C5 before.

**Consequences.** The run can restate GOLD only if ADR-001 passes and X62 closes. It can end below
GOLD on one grader's grade the main thread cannot refute.

## D-02 — Method: the last run's, with every grader on Opus 5.5

- **Status:** Accepted (approved by the owner in the plan, 2026-11-29)
- **Date:** 2026-11-29

**Context.** The window is `6a0eb2a..7b77763`: 15 commits, 207 files, 73 of them under `src/`,
ADR-0097 to ADR-0104. The session running this audit wrote none of it. One earlier session wrote
the fixes of #311 to #315 and #364 and ADR-0101 to ADR-0104; the fixes of #308 to #310 came just
before it. Written before a gate is run or a grader is started.

**Decision.** Reuse the last run's D-02, with these changes:

- **Every grader runs on Opus 5.5.** `code-reviewer` and `security-reviewer` default to Sonnet, so
  the call overrides the model.
- **Prompts and reports are files under `.git/saas-reaudit-2026-11-29/graders/`**, as is every
  gate log and reproduction script (the last run's D-07).
- **New finding ids are `Z`:** Z1 to Z19 security, Z20 to Z39 fork and API, Z40 to Z59
  architecture, Z60 to Z79 queue and lifecycle.
- **Lanes**, four graders in parallel, started after `npm ci`:
  - `security-reviewer`: Y6 and Y7 first; Y11, #351; C5 (V3), C6 (V1, V2), S1; the P3s carried in
    #317; X7 to X10, #238, B-17; ADR-0097, 0098, 0099, 0101 and the scrubbing side of 0103;
    categories 1 and 4; a fresh pass.
  - `code-reviewer`, fork and API: C1 by reading, C2, C3 (V5), S2; Y20, Y22 and #364; the P3s
    carried in #318; ADR-0104; categories 2, 6, 7 and 11; a fresh pass.
  - `code-reviewer`, queue, email, process lifecycle, CI and deployment: X62 first, X60; Y61, Y62,
    Y64; the P3s carried in #319; #243, #252, #253, #262, #276; ADR-0100, 0102, 0103;
    categories 5 and 8; a fresh pass.
  - `architecture-auditor`: C4 (V4); the P3s carried in #320, X51, T6, R7, R9, N11, ADR-0037; the
    registry 0001 to 0104; the rules files against the code; categories 3, 9 and 10; a fresh pass.
  - C1 is graded by the fork run on four clones.
- Each grader is told what a finding claimed, never what its fix does, and to ignore status text:
  `docs/internal/`, the audit paragraph, PR and issue bodies, git history and its own memory. An
  ADR is read as a claim after the findings are graded from the code. Graders run no code. The
  main thread runs every gate and reproduction, checks the lines each grade rests on, and
  originates no grade.

**Known exposure, recorded and not prevented.** Every subagent loads the repository's `CLAUDE.md`
and `.claude/rules/`, and `security.md` now describes how Y6, Y7 and Y11 were fixed. Each grader
is told to read the rules files as claims, never as evidence, and to report the exposure as a
slip.

**Options considered.** The last run's model split: rejected by the owner, who asked for Opus.
Moving the graders out of the repository so the rules files do not load: rejected, a grader must
read the tree, and the files would load from it.

**Consequences.** Independence is of session and of context; the graders share this session's
model. The run replaces `node_modules` in this checkout, and creates and removes throwaway
containers and scratch clones.

## D-03 — A confirmation is recorded in the audit, not in the frozen register

- **Status:** Accepted (approved by the owner in the plan, 2026-11-29)
- **Date:** 2026-11-29

**Decision.** The last run's D-03 stands: a fix confirmed or refuted is recorded in the dated
audit's § 4, by id and issue number; the register and the dated todos are not touched; a finding
that does not hold, and every new one, becomes a GitHub issue the owner files. The last run's D-10
also stands: security findings are published like the rest. #308, #309 and #310 are closed, with
the owner's OK, only when D-01 item 4 is met.

**Consequences.** Whoever asks whether a row was confirmed reads the latest dated audit.

## D-04 — The first host `npm test` failed on this run's own broker login

- **Status:** Accepted (the owner's reading, 2026-12-01; see the Decision)
- **Date:** 2026-11-29

**Context.** Written when the first host gate run came back, before any grader reported and before
any rerun. On Node 24.22.3 after `npm ci` (exit 0), `npm test` exited 1: the unit project failed
three tests of 1992 in one suite, `__tests__/unit/config/zodEnv.production-guard.test.ts`, so the
integration project never ran. The three are the refusals of the default broker login in
production and staging ("refuses default RABBITMQ_USER …", "… RABBITMQ_PASSWORD …", "refuses
RABBITMQ_USER, naming staging"): each expected a refusal and got none.

This run's env file exported `RABBITMQ_USER`, `RABBITMQ_PASSWORD` and `RABBITMQ_URL` for its
throwaway broker, which CI does not: CI's broker keeps the default `guest` login. The cause was
reproduced on that suite alone: with those three exported, exit 1, 3 failed and 60 passed; with
them unset, exit 0, 63 passed.

**Decision.** The main thread takes none: D-01 item 1 sends a failure with a cause outside the
repository's code to the owner, with both sets of numbers. It records the first run as it was,
re-lays the throwaway broker as CI's (`guest`, no broker login exported), runs `npm test` again on
the host and in the Linux container, and puts the reading to the owner with all of the numbers
before the verdict is written.

The owner chose on 2026-12-01, with D-07: **criterion 2 is judged on the reruns and on CI**, whose
push runs on `7b77763` are green in every workflow; the first run is recorded with its reproduced
cause. The reading was made after the result, and the audit says so.

**Options considered.** Judging the gate on the rerun alone: that is the reading D-01 reserves for
the owner. Counting the first run as a failure of criterion 2: it would record a setting of the
audit's environment as a defect of the repository. Whether a unit test that reads the caller's
environment is itself a finding is the graders' to say, not the main thread's.

**Consequences.** Until the owner reads it, criterion 2 is unresolved on this run. The run's later
gates use the CI-like broker; `test:unit:coverage` on the first gate run, which shared the same
environment, is recorded the same way.

## D-05 — The queue grader keeps X62 open at P3, on the API process

- **Status:** Accepted (it applies D-01 as approved; the main thread decides nothing new)
- **Date:** 2026-11-29

**Context.** Written when the queue grader's report arrived, before any X62 reproduction was run
and before the other three graders reported. It graded **X62 open-progressed, P3**:

- Closed in the worker: one set of job slots sized by `DB_POOL_MAX` is shared by every consumer
  (`src/worker.ts:79-129`), the prefetch is capped to it (`RabbitMQConsumer.ts:81-84`), and every
  read and write inside a job passes its transaction, so no worker job waits on the acquire
  timeout.
- Still holds: each email job still sends inside its transaction, bounded at 10 s
  (`SequelizeMessageIdempotency.ts:48-64`, `TimeoutEmailSender.ts:15`). On a failed publish the
  API process runs all five email jobs itself, with no slots, on the pool that serves HTTP
  (`feature.ts:181-197`, `:219-236`); with the queue off, invite and email change also send inside
  a transaction. P3: it needs a broker fault and a slow provider together, and costs latency or a
  500, no data.

**Decision.** D-01 items 3, 4 and 7: X62 is a GOLD condition, closed-confirmed only when its
grader grades it closed, and a grader's grade stands unless a reproduction refutes it. So X62 is
**not closed-confirmed** unless the main thread refutes the grader's open ground by reproduction.
The main thread runs D-01 item 4's four worker runs, and the grader's API ground as the grader
describes it: the broker stopped after boot, `DB_POOL_MAX=2`, a sender that blocks 10 s, twenty or
more invites at once from distinct users, and other database requests timed alongside. It does not
regrade the severity.

**Options considered.** Reading the worker as the whole of X62, since the last run's reproduction
was of the worker: rejected, the claim given to the grader named "both processes that can run a
job", and choosing a narrower reading after the grade is the main thread grading. Treating P3 as
too small to gate: rejected, D-01 counts the grade, as the last run's D-05 did.

**Consequences.** If the ground stands, a clean GOLD is not restated on this run, whatever ADR-001
says, and X62 stays open (#310) with this run's grade. The rest of the verdict waits on the other
three graders and on D-04.

## D-06 — C5 and C6: open-progressed on the purpose, closed on their routes

- **Status:** Accepted (it applies ADR-012 and D-01 item 3 as approved)
- **Date:** 2026-11-29

**Context.** Written when the security grader's report arrived, before Y6 or Y7 was reproduced.
The grader graded C5 and C6 **open-progressed** against their whole purpose, and answered the
rules' one-line question **"all named routes closed: yes"** for both: V3 for C5, V1 and V2 for
C6. What it found open is Y1 and Y2 beside C5 and Y3 and Y4 beside C6, each P3, carried from the
last run and none on ADR-012's lists. It graded **Y6 and Y7 closed-confirmed**, #351 closed, and
moved two category 1 items from Partial to Pass, on Y6 and Y7.

**Decision.** ADR-012: a caveat closes on its named routes, and a route found off the list "is a
new finding with its own id and severity; it reopens no caveat". D-01 item 3 grades C1 to C6 as
regression reads against those routes. So C5 and C6 count as **closed on their routes** for D-01,
on the grader's own answer, and the audit records both of its words: open-progressed on the
purpose, every named route closed, with Y1 to Y4 named beside. The last run recorded the same
state as closed-confirmed with Y1 to Y3 beside. Y6 and Y7 still need the main thread's
reproduction (D-01 item 4) before they are closed-confirmed.

**Options considered.** Counting "open-progressed" as open: rejected, it reads the grade against
the purpose ADR-012 took out of the closing rule, on findings ADR-012 says reopen nothing. Asking
the grader to choose again: not needed, the rules asked for both answers and it gave both.

**Consequences.** C5 and C6 do not block a restated GOLD on this run; Y1 to Y4 are named among the
open P3 findings.

## D-07 — The first Linux `npm test` lost two Jest workers to the memory limit

- **Status:** Accepted (the owner's reading, 2026-12-01; see the Decision)
- **Date:** 2026-11-29

**Context.** Written when the Linux container run came back, before any reproduction. In a
`node:24-bookworm` container laid out like CI's integration job, on Node 24.22.3 after `npm ci`,
five of the six ADR-001 commands exited 0. `npm test` ran three times:

| Run | Exit | Unit                                | Integration |
| --- | ---- | ----------------------------------- | ----------- |
| 1   | 1    | 1984 passed, 1 skipped, of 1985 run | not run     |
| 2   | 0    | 1991 passed, 1 skipped              | 397 passed  |
| 3   | 0    | 1991 passed, 1 skipped              | 397 passed  |

In run 1 two suites, `worker-shutdown.test.ts` and `dockerfile.test.ts`, "failed to run": each
lost its Jest worker to SIGKILL, and no assertion failed. The Docker VM has 6 GB shared by eight
containers, the owner's five among them; its kernel log records a global out-of-memory kill of two
processes of about 1.4 GB each, inside one container, 93 s apart and about 19 minutes before the
log was read, which is during run 1 and matches the two workers (the log's two other kills are
days older). The unit
project runs with `--maxWorkers=75%`, three workers on this VM's four CPUs. The last run saw the
same kill on fork B (its Y24 note).

**Decision.** The main thread takes none. D-01 answers this twice: item 8 ("a failure seen twice
is a failure, and one seen once is recorded and gets a flake issue"), under which run 1 is a
failure seen once, and item 1 ("a failure on either fails it, unless the main thread reproduces a
cause outside the repository's code; the reading then goes to the owner"). The main thread did not
choose between them in sight of the result, as the last run's D-08 did not. It puts both, with
D-04, to the owner before the verdict, and drafts an issue for the kill whichever is chosen.

The owner chose on 2026-12-01, with D-04: **criterion 2 passes**, judged on runs 2 and 3, the host
reruns and CI; run 1 is recorded with its cause, and the kill gets a flake issue draft (item 8).

**Options considered.** Counting run 1 as a failure of criterion 2 outright, or dropping it as
noise: either is the main thread reading the rule after the result. Rerunning until three pass in
a row: rejected, it measures luck, as the last run's D-04 said.

**Consequences.** Criterion 2 waits on the owner's reading of D-04 and D-07. The other runs of
every command, on both machines, are green.

## D-08 — X62: the worker runs are closed; the grader's API ground stands

- **Status:** Accepted (it applies D-01 and D-05 as approved)
- **Date:** 2026-12-01

**Context.** D-05 left two sets of runs, on the built evidence commit against the throwaway
database and broker, with a stand-in sender that answers after a fixed delay.

D-01 item 4's worker runs, all twelve or fifteen jobs queued before the worker started:

| Run | Pool | Sender | Prefetch | Jobs                          | Answered | Last at | Into retry | Longest idle in tx |
| --- | ---- | ------ | -------- | ----------------------------- | -------- | ------- | ---------- | ------------------ |
| 1   | 5    | 3 s    | default  | 12 verification, 1 leftover   | 13 of 13 | 11.6 s  | 0          | 3.0 s              |
| 2   | 2    | 3 s    | default  | 12 verification               | 12 of 12 | 19.3 s  | 0          | 3.1 s              |
| 3   | 1    | 9 s    | default  | 12 verification               | 12 of 12 | 109.8 s | 0          | 9.0 s              |
| 4   | 1    | 9 s    | 12       | 15, three on each email queue | 15 acked | 109.5 s | 0          | 9.1 s              |

In run 4 the three verification jobs sent nothing, because this run's fixture had marked those
users verified, and a verification job owes no email to a verified user
(`RequestEmailVerification.ts:64-70`); twelve emails were answered and all fifteen jobs acked. The
worker logged "Running at most 1 jobs at once"; no connection was idle in a transaction longer
than one send, and none waited on a lock.

The queue grader's API ground (D-05), twenty verified inviters inviting at once, `DB_POOL_MAX=2`,
a profile read timed once a second alongside:

| Mode                      | Sender | Invites           | Acquire timeouts in the log | Slowest profile read |
| ------------------------- | ------ | ----------------- | --------------------------- | -------------------- |
| broker stopped after boot | 10 s   | 20 × 500          | 6                           | 69.1 s, 200          |
| broker stopped after boot | 9 s    | 14 × 201, 6 × 500 | 7                           | 60.0 s, 500          |
| queue off (the default)   | 9 s    | 16 × 201, 4 × 500 | 4                           | 71.2 s, 200          |

The 10 s run set the sender to the send timeout itself, so every send timed out; the 9 s runs
are the ones that measure the ground. The 500s past 60 s are `SequelizeConnectionAcquireTimeoutError`.

**Decision.** D-01 item 4's worker half reproduces closed. The grader's open ground is not refuted:
it reproduces, on the broker-fault path and on the shipped default with the queue off, where an
invite holds a pooled connection for its send and requests that need none wait past the acquire
timeout. Under D-01 items 3, 4 and 7, **X62 is not closed-confirmed**; it stays open-progressed at
the grader's P3, and #310 stays open with this run's grade. A clean GOLD is not restated on this
run.

**Options considered.** Closing X62 on the worker runs, which are the last run's reproduction:
rejected, as in D-05, the claim named both processes. Discounting the queue-off run because the
grader named the broker fault: rejected, the grader named the queue-off sends as part of the same
ground (`InviteUserToOrganization.ts:111-115`), and they reproduce.

**Consequences.** The verdict can be no better than GOLD WITH CAVEATS, X62 named as what blocks,
and that only if ADR-001 passes (D-04, D-07).

## D-09 — Four scorecard items move, each on a grader's grade

- **Status:** Accepted (it applies D-01 item 9 as approved)
- **Date:** 2026-12-01

**Context.** The 65-item scorecard read 49 / 12 / 4 on 2026-11-14. D-01 item 9: an item moves only
on new evidence, a grader's grade on its driver or a new finding, reproduced where it can be run.

**Decision.** Four items change; every other keeps its grade, its grader having found no new
evidence.

- **1. Password reset: Partial to Pass**, on Y6 closed-confirmed (security grader; reproduced on
  the change and the reset paths, D-01 item 4).
- **1. Email verification: Partial to Pass**, on Y7 closed-confirmed (security grader; reproduced).
- **3. Multi-tenancy readiness: Pass to Partial**, on Z40, a new P2 (architecture grader;
  reproduced: a member of two organizations got 409 "Duplicate value" creating a metric, and a
  category, whose name they already use in the other).
- **10. Consistent naming conventions: Pass to Partial**, on the architecture grader's grade on
  its driver: adapters split between `*RepositorySequelize` and `*RepoSequelize`, factories
  between `fromProps` and `fromPersistence`. The grader said it cannot tell whether the split is
  new since the last run; item 9 counts a grader's grade on its driver as the new evidence, and the
  main thread regrades nothing.

The total stays 49 / 12 / 4. Category 1 is 83% (5 / 0 / 1); category 3 falls to 70% and
category 10 to 70%, neither gated by ADR-001.

**Options considered.** Holding the naming item at Pass because the grader could not date its
evidence: rejected, that would be the main thread regrading.

**Consequences.** Every category ADR-001 gates is at 80% or more: 1 at 83%, 4 at 88%, 6 and 7 at
100%, 8 and 11 at 92%.
