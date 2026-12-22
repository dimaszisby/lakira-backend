# SaaS re-audit, dated run of 2026-12-22 — Decisions Log

`D-NN` entries scoped to this kit. ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012) refer to
`docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last run" is
`audit-2026-12-19.md` and its kit, `saas-reaudit-2026-12-19`.

---

## D-01, the verdict rule, fixed before the evidence

- **Status:** Accepted (approved by the owner in the plan) · **Date:** 2026-12-22

**Context.** The last run found GOLD, with eight P2s open. Three of them, J60 to J62, and two P3s, J63
and J64, are about a Redis that is up but unwell; #430 is a client that never reconnects. All six, and
#375's architecture P3s and Q40's entity half, are recorded fixed and none is confirmed. When this was
written the main thread had read the rules files and `CLAUDE.md` (which describe ADR-0123's cache
deadline), the body of #442, the window's commit subjects, the last run's kit and its audit §§ 1 to
4.3, 6, 7 and 9, and the open or closed state of the carried issues. It had not read the window's
`src/` changes, its ADRs or its PR bodies.

**Decision.**

1. **ADR-001** is evaluated criterion by criterion. Its six commands run on Node 24 after a clean
   `npm ci`, on the host and in a `node:24-bookworm` container laid out like CI's integration job.
   Green on both passes criterion 2. A failure on either fails it, unless the main thread reproduces a
   cause outside the repository's code; that reading goes to the owner.
2. **Outcomes, in this order:**
   1. any ADR-001 criterion fails: **NOT FORK-READY**, naming it;
   2. ADR-001 passes, every GOLD condition is closed-confirmed and no P1 stands unrefuted: **GOLD**,
      naming every open P2 and P3;
   3. otherwise **GOLD WITH CAVEATS**, naming what blocks.
3. **The GOLD conditions are nine:** C1 to C6, S1 and S2, read against the routes ADR-012 names (C1 by
   the fork run), and X62. All nine were closed-confirmed by the last run, so each is a regression read
   here. X60, Q1, Z1 and K3 are regression reads too; one found open is a new finding at its grader's
   severity. A caveat graded open-progressed on its whole purpose with every named route closed counts
   as closed.
4. **The fixed Redis findings are not GOLD conditions.** Each is closed-confirmed only when the queue
   grader, told the claim and not the fix, grades it closed **and** every bar below is met in three
   trials, each beside a control with Redis healthy. Unless a bar says otherwise: a production build,
   `NODE_ENV=production`, rate limiting on, the queue off, and "paused" means `docker pause` on the
   Redis container, so the connection stays open and nothing answers.
   - **J60** (the claim: a Redis that hangs stalls cached reads and most writes with no time limit).
     With Redis paused for 30 s, `GET /metrics`, a category list, the dashboard and a log create each
     answer in under 2 s with the database's data; the control gives the same answers.
   - **J61** (the claim: with Redis hung, metric creates hold their transactions open and take the
     whole pool). With Redis paused and `DB_POOL_MAX=5`, ten concurrent metric creates all answer 201
     in under 2 s; `pg_stat_activity` shows no connection `idle in transaction` for over 1 s; a profile
     read beside them answers in under 2 s.
   - **J62** (the claim: a Redis that refuses writes turns good requests into 500s, some after they
     committed). In both states, a tiny `maxmemory` with `noeviction` and a failed snapshot
     (`MISCONF`), with the caches warm: the dashboard, the category list and `GET /metrics` answer 200;
     a create and an update of a metric, a log and a category answer 2xx; five log creates without
     `loggedAt`, each sent once, write exactly five rows.
   - **J63** (the claim: dummy-log jobs keep shared worker slots while they wait on a hung Redis, and
     stop every email queue). With Redis paused, the queue on, a worker on `DB_POOL_MAX=2`, two
     dummy-log jobs queued and then a password-reset email: the email reaches the mail stand-in in
     under 2 s, as in the control.
   - **J64** (the claim: with Redis hung, a clean stop runs out its deadline). With Redis paused,
     SIGTERM to the API and to the worker: each exits 0 in under 5 s. The last run measured exit 1
     after 25.0 s.
   - **#430** (the claim: with `REDIS_REQUIRED=false`, the client never reconnects after its retry
     budget). Redis stopped for 120 s, then started: within 30 s of its return and with no restart, a
     limiter counts in Redis (its `rl:` key appears and the limit trips at its maximum), a cache read
     writes its key, and the process logs the switch back once. The control is a 10 s outage. A run
     that does not show the client giving up during the outage is void.
   - **J44** is graded with J62, and J66 to J69 by reading; none of them has a bar.
5. **The architecture items**, #375's (Z41 to Z45, the naming split, X46's rest) and #388's entity
   half, are closed-confirmed when the architecture grader grades them closed and a lint or test
   reproduction agrees. Z41's is the last run's case: an aliased `require` in a domain `.cjs` must
   fail lint. #388's: names of 65, 255 and 300 characters and of three spaces answer 400, refused by
   the entity, and 64 characters answers 201.
6. **J1 and J2** are graded by the security grader from their private advisories, and are
   closed-confirmed only if a reproduction agrees. They are not conditions. The public record gives
   their id, severity, area and grade only.
7. **A new finding:** a P0 fails ADR-001. A P1 the main thread reproduces, or cannot refute by
   reproduction, blocks GOLD. P2 and P3 are filed and named and do not gate. A fix item 4, 5 or 6 does
   not confirm stays an open finding at its grader's severity.
8. **Who grades.** A grader's grade stands unless a reproduction refutes it. The main thread
   originates no grade and changes no severity; what it measures goes back to the grader as facts.
9. **The test gate.** Green on the first run is green. A failure is run twice more: seen twice, it is a
   failure; seen once, it is recorded and gets a flake issue. A Jest worker killed for memory goes to
   the owner under item 1.
10. **The carried items** are graded and reported, and are not conditions. The run reopens no issue
    closed before the window. #417, answered before the run ends, is graded by whether the code matches
    the answer; unanswered, it is reported as waiting on the owner.
11. **The scorecard.** An item moves only on a grader's grade or a new finding, reproduced where it can
    be run.

**Options considered.** Making J60 to J62 or #430 GOLD conditions: rejected, they are P2s, and the last
run's D-01 item 8 says a P2 is named and does not gate; changing that now, after their fixes, would
move the bar toward the result. Bars of "no 500" alone for J62: rejected, the claim includes writes that
committed and answered 500, and a retry that wrote a second row, so the row count is part of the bar.
Stopping Redis rather than pausing it for J60, J61, J63 and J64: rejected, a stopped Redis is K61's
case, already closed; the claims are about a Redis that holds the connection and does not answer.

**Consequences.** GOLD holds only if ADR-001 passes, the nine conditions hold and no P1 stands. A Redis
fix that is not confirmed does not change the verdict; it stays an open finding, and its issue gets a
reopen drafted (D-03).

## D-02, method

- **Status:** Accepted (approved by the owner in the plan) · **Date:** 2026-12-22

**Decision.** The last run's published method, with these points:

- **Lanes**, four graders in parallel on Opus at high effort, each with a fresh pass, the model and
  effort set in the call:
  - `code-reviewer`, queue and lifecycle: **J60 to J64, J44 and #430 first**; X60 and X62 as regression
    reads; J66 to J69 (#438), #425, #376, #392; Y64 (#316); #417 as item 10 says; ADR-0122 and
    ADR-0123; categories 5 and 8.
  - `architecture-auditor`: **#375's items and #388's entity half**; C4; J41 to J43 and J45 to J50
    (#437); #424, #426, #391; the registry 0001 to 0123; the rules files against the code;
    categories 3, 9 and 10.
  - `security-reviewer`: **J1 and J2**, from their advisories; C5, C6, S1; Q1, Z1 and K3 as regression
    reads; J3 to J6 (#435), #422, #389; categories 1 and 4.
  - `code-reviewer`, fork and API: C1 by reading, C2, C3, S2; J20 to J28 (#436); #421, #423, #410,
    #415, #416, #390, W7 (#403); categories 2, 6, 7 and 11.
  - An id the prompts miss gets a supplementary grader, not a main-thread reading.
- **What a grader is told:** each claim in the words of the audit or issue that raised it, never its
  fix. It reads `CLAUDE.md` and `.claude/rules/` as claims; ignores `docs/internal/`, PR and issue text,
  git history and its memory; reads an ADR only after grading from the code; runs nothing; writes only
  its report, to this run's `graders/` folder, as it goes; **does not write `.claude/agent-memory/`**;
  lists its slips, the rules-file exposure among them.
- **Before any grader starts**, a `grep` shows every id above in a prompt.
- **A citation sweep** on Sonnet at medium effort checks every cited `path:line` and grades nothing.
- **What the main thread reads:** nothing under `~/.claude/projects/` beyond the memory index, and
  nothing in `.git/` beyond the Node builds and this run's folder. Issue bodies and the two advisories
  for claims only. Scripts and prompts are new.
- **Finding ids are `H`**, unused by every earlier run: H1 to H19 security, H20 to H39 fork and API,
  H40 to H59 architecture, H60 to H79 queue and lifecycle.
- **Order:** graders only read, so they run beside the gates. Timed reproductions run with nothing else
  running. Unit and integration never run together.
- **Runtime:** the newest official Node 24, checked against `SHASUMS256.txt`.

**Known exposure, recorded and not prevented.** Every grader loads the rules files; `security.md`
describes ADR-0123's cache deadline. The main thread's memory index names #429's fix and #430's
follow-up. The main thread has read the window's commit subjects.

**Options considered.** Reusing the last run's scripts or prompts: rejected, the owner's rule for this
session, and they sit in a folder this session does not read. Letting graders run tests: rejected, it
mixes grading with reproduction.

**Consequences.** Results compare with the last run by the method its audit states, not by shared code.

## D-03, where results are recorded

- **Status:** Accepted (approved by the owner in the plan) · **Date:** 2026-12-22

**Context.** #430, #433, #434 and #375 were closed on 2026-12-21 and 2026-12-22, before any dated run
graded their fixes. #442 asks that each issue the run confirms be closed with a comment citing the
audit; for these four that is no longer possible.

**Decision.** Results go in the dated audit's § 4 by id and issue number; the register and dated todos
are untouched. For the four closed issues, a comment citing the audit is drafted where the run confirms
the fix, and a reopen with this run's grade where it does not. An open issue the run confirms, #388
among them, gets a closing comment drafted. Nothing is posted without the owner's OK. New findings are
drafted to `.git/ISSUE_BODY-reaudit-1222-*` with labels. A new security finding someone could exploit
is drafted as a private advisory instead, and the public audit gives its id, severity and area only.
J1's and J2's grades go to the owner as notes for their advisories. K3's advisory stays unpublished,
and nothing promotes `dev` (#407).

**Options considered.** Reopening the four now, so the run can close them: rejected, it reverses an
owner's action before any evidence, and a comment carries the same record. Treating their closure as
evidence: rejected, a status is not evidence of what a fix does.

**Consequences.** Such a finding still counts in the verdict and is named there. The four issues'
record of confirmation is a comment, not a closure.

## D-04 — J63, the X62 runs and J1 run in staging mode

- **Status:** Accepted
- **Date:** 2026-12-22

**Context.** D-01 item 4 runs each Redis case on a production build with `NODE_ENV=production` unless
its bar says otherwise. J63's bar is an email reaching the mail stand-in, and production refuses the
stand-in at startup (ADR-0048); its only provider is a real one, which this run never calls.
**Decision.** J63, the X62 and X60 regression runs and J1's link run on the same production build with
`NODE_ENV=staging` and the stand-in. Every other case runs with `NODE_ENV=production`, Postgres over
TLS with a verified certificate.
**Options considered.** Sending to the real provider with a fake key: rejected, it would send data to
an outside service. Skipping J63: rejected, #442 names it.
**Consequences.** Staging differs from production in what startup allows, not in the queue, cache or
Redis code these cases exercise.

## D-05 — The supplementary grader's H63 and H64 become H70 and H71

- **Status:** Accepted
- **Date:** 2026-12-22

**Context.** D-02 gives the queue lane H60 to H79. The supplementary grader for Y65, an id whose
claim the queue prompt left out, was given H63 to H65 by the main thread, inside that range. The
queue grader raised its own H63.
**Decision.** The queue grader keeps H63. The supplementary grader's H63 (the smoke's release wait
fails on one transient error) and H64 (a job timeout between migrations and the hook) are recorded as
H70 and H71. The grader reports stay as written; the audit gives the mapping.
**Options considered.** Renumbering the queue grader's: rejected, its range was the one D-02 set.
**Consequences.** None beyond the mapping. The slip was the main thread's.

## D-06 — Two readings put to the owner: Q40's entity half and Z45

- **Status:** Accepted (the owner chose both readings that close, 2026-12-22)
- **Date:** 2026-12-22

**Context.** D-01 item 5 closes #388's entity half when the architecture grader grades it closed and a
reproduction agrees, and wrote the bar as names "refused by the entity". The reproduction gave the
last run's answers: 65, 255 and 300 characters and three spaces answer 400, 64 answers 201, a padded
name is stored trimmed. Each refusal comes from the request schema (`body.name`); writes still skip
the entity. From the code alone the grader grades it open-progressed, P3; it grades it closed if
ADR-0110, which keeps category writes off the entity, is the owner's decision. Z45 has the same shape:
`Membership.changeRole` sets no timestamp, and the entity holds none to set; the row's `updated_at`
is stamped by the ORM. Closed if the claim is pattern drift, open-unchanged P3 if every entity
mutation must stamp the entity.
**Decision.** Not taken by the main thread (D-01 item 8); both readings went to the owner. The owner
chose ADR-0110 as the decision for categories, so Q40's entity half is closed, and read Z45 as
pattern drift, so it is closed. The audit records that #388 closes on the owner's reading, not on
item 5's bar as written.
**Options considered.** Taking ADR-0110 as settling it: rejected, the last run's grader read the same
record and kept the item open, and item 5's bar names the entity.
**Consequences.** #388 gets a closing comment drafted, posted with the owner's OK. Neither item gates
the verdict.

## D-07 — J41 is graded through J60 and J61; H61 is J61's remaining half

- **Status:** Accepted
- **Date:** 2026-12-22

**Context.** D-02 gives an id a supplementary grader when no prompt carries its claim. The
architecture prompt named J41 without its claim, and the grader left it ungraded. The 2026-12-19
record states that J41 is the same as J60 and is the same code as J61 (`audit-2026-12-19.md:344-345`).
That record's J61 row also reports a list read beside a create caching the old list in 2 of 60
trials; the queue grader was told that sentence and raised it as H61.
**Decision.** J41 takes the grade of J60 and J61, which the queue grader graded with their claims; no
supplementary grader runs for it. H61 is recorded as the remaining half of the 2026-12-19 J61 claim,
not as a new defect, and is reproduced with the earlier run's measure (60 trials, Redis healthy).
**Options considered.** A supplementary grader for J41: rejected, it would grade J60 and J61's code
a second time with the same claim. Counting J61 open because of its tail: rejected, D-01 item 4 set
J61's bar on the pool and the transaction, and the tail gets its own id and severity.
**Consequences.** The audit names the mapping in J41's row and in H61's.

## D-08 — A scorecard item that moves without a code change goes back to its grader with the rubric question

- **Status:** Accepted
- **Date:** 2026-12-22

**Context.** The security grader graded category 1's "JWT / session-based auth" Partial (K4) and
a second item Partial (J2): 67%, under ADR-001 criterion 3's 80%, which under D-01 item 2
gives NOT FORK-READY. The 2026-12-19 run graded both Pass with K4 and J2 open (J2 at P2), and the
window changed neither. The checklist the graders get defines Pass, Partial and Missing by name
only. Other categories moved the same way, without a code change: 2 (100% to 83%), 5 (75% to 83%)
and 11 (92% to 83%), none across a bar.
**Decision.** The main thread changes no grade (D-01 item 8). It puts the published grade and the
missing definition back to the security grader as facts, and asks for the standard it applies and
the item grades under it, applied the same way to all 14 items of categories 1 and 4. The answer
stands, whatever it does to the verdict, and the audit reports the movement and its cause. The
rubric's missing definition is recorded as a finding of the method for the next run.
**Options considered.** Keeping the last run's grades: rejected, D-01 item 10 moves an item only on a
grader's grade, and the main thread would be originating one. Taking 67% as it stands without asking:
rejected, a verdict that turns on an undefined word should rest on a stated standard.
**Consequences.** If the grader keeps Partial on both, ADR-001 fails on criterion 3 and the verdict is
NOT FORK-READY, with no code having changed; the record says so plainly.

## D-09 — Category 1 at 75% under the grader's stated standard: the verdict D-01 gives, put to the owner

- **Status:** Accepted (the owner chose to apply D-01 as written, 2026-12-22)
- **Date:** 2026-12-22

**Context.** Asked under D-08, the security grader stated its standard: Pass when the capability does
what the item names, open P3 findings counting as findings and not against the item; Partial when
part of the capability is missing or an open P0 to P2 finding defeats a control the item names;
Missing when there is no capability. Applied the same way to all 14 items of categories 1 and 4, it
gives category 4 at 100% and category 1 at 4 Pass, 1 Partial (on J2, P2) and 1 Missing (OAuth): 75%. ADR-001 criterion 3 asks 80%. No
record puts OAuth out of scope; ADR-0098 calls it a listed deferral. The 2026-12-19 run graded the
same item Pass with J2 open at P2 ("J2 fails no item"), a rule under which only a missing capability
lowers an item; the window changed none of J2's code.
**Decision.** Not taken by the main thread. Read as written, D-01 item 2.1 gives NOT FORK-READY:
ADR-001 fails criterion 3, and the run found no regression. The owner is asked whether the record
states that verdict, with its cause, or whether the owner takes a decision that changes the input
(for example a recorded scope decision on OAuth, or a rubric for Partial), knowing that a decision
taken after the evidence would apply from the next run, not to this one.
**Options considered.** The main thread re-grading the item to the last run's rule: rejected, D-01
item 8. Averaging the two runs' standards: rejected, no rule says so.
**Owner's answer.** Apply D-01 as written. The record states NOT FORK-READY for `a97307b`, and that
it comes from the grader's standard applied to J2, not from a regression.
**Consequences.** The verdict falls from GOLD with no code regressed. Fixing J2 restores criterion 3
on the next run; so would an owner decision on scope or on the rubric, taken before that run.
