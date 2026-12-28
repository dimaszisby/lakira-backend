# SaaS re-audit, dated run of 2026-12-28 — Decisions Log

`D-NN` entries scoped to this kit. ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012,
ADR-013) refer to `docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last
run" is `audit-2026-12-23.md` and its kit, `saas-reaudit-2026-12-23`.

---

## D-01 — The verdict rule, fixed before the evidence

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-28

**Context.** The last run gave GOLD for `217c5c8`. This one grades `ecc1c73b`. When this was written the
main thread had read: `CLAUDE.md`, the rules files and a memory index, which describe many of this window's
fixes; the bodies of #548 and of the issues it names; the last run's audit and kit; the first part and § 8 of
`FINAL-AUDIT-SUMMARY.md`; the findings log and remediation plan of the security audit of 2026-12-26; the
window's commit subjects, file names and ADR titles; and the advisories of J1, J2 and K3. It had not read
the window's changes to `src/`, the text of its ADRs, a pull request body or an issue comment.

**Decision.**

1. **ADR-001** is evaluated criterion by criterion. Its six commands run on Node 24 after a clean `npm ci`,
   on the host and in a `node:24-bookworm` container laid out like CI's integration job. Green on both
   passes criterion 2. A failure on either fails it, unless the main thread reproduces a cause outside the
   repository's code; that reading goes to the owner.
2. **Outcomes, in this order:**
   1. any ADR-001 criterion fails: **NOT FORK-READY**, naming it;
   2. ADR-001 passes, every GOLD condition is closed-confirmed and no P1 stands unrefuted: **GOLD**, naming
      every open P2, and the P3s by issue;
   3. otherwise **GOLD WITH CAVEATS**, naming what blocks.
3. **The GOLD conditions are the last run's nine:** C1 to C6, S1 and S2, read against the routes ADR-012
   names (C1 by the fork run), and X62. X60, Q1, Z1, K3, J1, J2, J60 to J64 and #430 are regression reads:
   one found open is a finding at its grader's severity.
4. **G24, N7, N6's fixed part and G2** are each closed-confirmed only if the grader finds it closed **and**
   its bar in D-02 is met. A bar has a positive control: the same script shows the defect on `217c5c8`
   first. If it cannot, the item is graded by reading and the audit says so. None is a GOLD condition; one
   that is not confirmed stays an open P2 (G2: P3) and acts through the scorecard.
5. **J1, J2 and K3** have private bars, written before this entry. The file's SHA-256 is
   `2caa7fa799850c9d652707260e4c27b0dfec2025176e178deabbb3eabb9ec64a`. The public record gives their id,
   severity and grade, and nothing else.
6. **The scorecard uses ADR-013's grades**, copied into every prompt word for word with the severity tags of
   the audit `README.md`. A Partial names the missing part or the finding. A grade that contradicts ADR-013
   on its face goes back to its grader once, and the answer stands. An item that moves says why.
   - Category 1 can score 83% at most and fails with any item Partial. The other gated categories pass with
     two Partials (category 4 with three) and none Missing.
7. **A new finding** counts the same whether the window brought it in or not. A P0 fails ADR-001. A P1 that
   is reproduced, or cannot be refuted, blocks GOLD. P2 and P3 are filed and named, and gate only through
   item 6.
   - Every P0, every P1, and every P2 that lowers an item of a gated category is put to a reproduction
     before the verdict, where one is possible. What it measures goes back to the grader as facts, once.
   - **Each finding is marked new or older**, by whether `217c5c8` has it. The last run's security grader
     ran at high effort and this run's at xhigh. If an older finding lowers a grade, the audit says that it
     was seen now and is not a regression. The verdict does not change for that reason: a fork gets the
     defect either way.
8. **A finding of the security audit of 2026-12-26**, `SEC-20261226-NNN`, is closed-confirmed when its
   grader finds it closed and, where D-02 gives a bar, the bar is met. One found open gets a P-grade from
   the audit `README.md`'s tags, not from its old label. `-007` and `-012` are not graded: they are settings
   of the repository on GitHub, and wait on the owner in #508.
9. **What could not be graded is never counted as passed.** If a safety check stops an output, or a harness
   cannot be made to work, the item is "not graded" with the reason. If it is a GOLD condition or an item of
   a gated category, the verdict is GOLD WITH CAVEATS at best, and names it.
10. **Who grades.** A grader's grade stands unless a reproduction refutes it. The main thread originates no
    grade and changes no severity. Where a grader says closed and a bar is missed, the item is open.
11. **The test gate.** Green on the first run is green. A failure is run twice more, alone: seen twice, it
    is a failure; seen once, it is recorded and gets a flake issue. A Jest worker killed for memory goes to
    the owner under item 1.
12. **Carried items** are graded closed, open, or **accepted**, when a record says it is kept and the code
    does what the record says. They are not conditions, and the run reopens no issue without the owner.
13. **A private finding counts like any other.** The public audit gives its id, severity and grade, and says
    which category it lowers. The owner is told at once.

**Options considered.** Making the four P2 fixes GOLD conditions: rejected, ADR-013 already makes an open P2
lower the item it defeats, and a tenth condition would change the gate between runs. Leaving older findings
out of the verdict, so that a stricter grader cannot lower it: rejected, the verdict describes the base and
not the window. A second opinion on any P2 in category 1: rejected, it would ask twice only when the answer
is unwelcome; a reproduction serves the same end. Counting an ungraded item as Pass or as Partial: rejected,
both invent a grade.

**Consequences.** Category 1 has no margin. One P2 that defeats a sign-in or session control gives NOT
FORK-READY, and the lane that looks for it is larger and reads harder than last time.

## D-02 — Method

- **Status:** Accepted (approved by the owner in the plan, the fifth grader with it)
- **Date:** 2026-12-28

**Decision.** The last run's published method, with these points.

**Evidence commit:** `ecc1c73b` (#547), the newest on `origin/dev` on 2026-12-28, every CI check green or
skipped by design. Later merges are outside the window.

**Lanes.** A script gives each of the window's 693 files to exactly one lane, by path. Changed lines are
additions plus deletions.

| Lane              | Agent                  | Files under `src/` | Lines there | All files | Categories  |
| ----------------- | ---------------------- | ------------------ | ----------- | --------- | ----------- |
| identity          | `security-reviewer`    | 77                 | 3324        | 140       | 1           |
| platform security | `security-reviewer`    | 23                 | 1232        | 102       | 4           |
| queue, lifecycle  | `code-reviewer`        | 18                 | 556         | 66        | 5, 8        |
| architecture      | `architecture-auditor` | 85                 | 2019        | 247       | 3, 9, 10    |
| fork and API      | `code-reviewer`        | 23                 | 1358        | 104       | 2, 6, 7, 11 |
| not graded        |                        | 0                  | 0           | 34        |             |

**Five graders, one more than the last run.** With four, one security grader would hold 100 of the 226 files and 54% of the
changed lines, in the two categories where one miss matters most. That lane is split in two, both
`security-reviewer` on Opus at xhigh.

- **identity:** sign-in, sessions, credentials, organizations, invites, owners, and their migration. J1, J2,
  K3, Q1, Z1, G2 (#464); Q2 to Q4 (#389); K2, K4 (#422); J3, J4 (#435); #415; Q64 (#392); J47, J48 (#437);
  X7, X10 and the missing `iss` and `aud` (#244); SEC-002, -003, -004, -009.
- **platform security:** configuration, logs, Sentry, telemetry's gates, limiters, the supply chain and the
  image. C5, C6, S1; Q6 (#389); K5 (#422); J5, J6, J65 (#435); #458; #238; X8, X9 (#244); SEC-001, -005,
  -006, -008, -010, -011, -013, -014; what N7's telemetry may leak.
- **queue and lifecycle:** X62, X60, J60 to J64, #430; N6 (#242), N7 (#241), Y64 (#316), #266; #447, #438,
  #425, #463, #457, #417; #392 but Q64; Y67 and the rests of #272 and N9 (#426); the daily staging check.
- **architecture:** C4; #391, #424, #446, #462; #437 but J45, J47 and J48; Y45 and #372 (#426); the rules
  files, agent files, skills and hooks against the code; the registry 0001 to 0155.
- **fork and API:** C1 by reading, C2, C3, S2; G24 (#460); #390, #410, #416, #421, #423, #436 with J45,
  #445, #461, W7 (#403); the contract gate.
- An id a prompt misses goes back to its lane's grader.

**How each lane gets through its share.** Each grader gets a list of its files, the diff of each against
`217c5c8` without commit messages, and both trees. It works in three passes: its named ids; then every file
on its list, `src/` first; then its categories. It writes one line per file as it goes: read in full, or read
in the diff, and what it found. A script compares that ledger with the list. A missing file goes back to the
grader, and a file never read is named in the audit. If a grader runs out of room, it resumes from its own
notes.

**Not graded, with the reason:** the 34 record files (`docs/internal/` and `SAAS-BASE-CHECKLIST.md`, the last
run's record in #465 among them); #236 and #237, deployment settings the tree cannot show; SEC-007 and -012.

**What a grader is told.** Each claim in the words of the audit or issue that raised it, never its fix.
`CLAUDE.md` and the rules files are claims. It ignores `docs/internal/`, PR and issue text, git history and
its memory; reads an ADR only after grading from the code; runs nothing; writes only its report, as it goes;
marks each finding new or older; lists its slips. Anything on J1, J2, K3 or an unfixed security hole goes in
a separate private report. Before a grader starts, a script shows every id above, ADR-013's table and the
severity tags in the prompts.

**Models.** The two security graders on Opus at xhigh, the other three on Opus at high, a citation sweep on
Sonnet at medium that grades nothing. Model and effort are set in each call.

**The public bars.** Each runs on the production build, beside a control. "Before" is `217c5c8`, by the same
script.

| Item            | Met when, on `ecc1c73b`                                                                                                                                                                                                                                                                                             | Before must show                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| G24             | On a fresh clone, the tutorial's steps for removing the example, as printed, each exit 0. Both migration commands exit 0 on an empty database, with the base's tables there and no metric table. A database migrated at `217c5c8`, with rows, migrates on and keeps them                                            | the migrations stop                                              |
| N7              | With a local collector: a slow request, an exhausted database pool and a waiting queue each show, where the grader says an operator reads them. The payloads hold no email, token, user id, path or SQL. With no collector set, nothing is sent; with one that never answers, requests and the stop are not held up | nothing reaches the collector                                    |
| N6, fixed part  | One organization's bulk jobs hold every slot they can. Another's reset email arrives within 5 s while that backlog still runs, 5 of 5                                                                                                                                                                               | a delay past 5 s                                                 |
| G2, with Q3     | An owner makes a member an owner, then leaves, and the new owner can manage the organization. Two owners who demote, remove or leave at the same moment never leave it with none, 0 of 50 for each pair                                                                                                             | `owner` refused; none left at least once, two owners set by hand |
| SEC-001         | 64 characters pass, 65 answer 400, on create and update                                                                                                                                                                                                                                                             | 65 accepted                                                      |
| SEC-002         | An invite whose sender was removed or demoted cannot be accepted, 3 of 3 each; one whose sender still may invite can                                                                                                                                                                                                | accepted                                                         |
| SEC-003         | After a lockout and a completed reset, the new password signs in at once, 3 of 3                                                                                                                                                                                                                                    | 429                                                              |
| SEC-004         | With one session's attempts used up, another session can still change the password and end sessions                                                                                                                                                                                                                 | refused                                                          |
| SEC-005         | The gate exits non-zero when the scan gets no answer, and on a report of `{}`                                                                                                                                                                                                                                       | exit 0                                                           |
| SEC-008 to -011 | Production refuses the dummy routes and warns about clear text; 65 characters before the `@` answer 400; an id in capitals shows a rename at once; a changed limiter default fails the check                                                                                                                        | each as its finding says                                         |
| Session limits  | A session 14 days unused, and one 30 days old however much used, no longer refresh; one inside both limits does (dates moved in the database)                                                                                                                                                                       | not run: new behavior                                            |
| Session list    | Only the caller's own; no token, hash or address; an ended session does not refresh; another user's id answers as an unknown one                                                                                                                                                                                    | not run: new behavior                                            |

SEC-006, -013 and -014 are graded by reading, with the image inspected for -014. Bars for the carried P3s are
the reproduction steps in their issues. The nine conditions and the regression reads use the bars in the last
audit's § 4.

**Order.** The graders only read, so they run beside the gates. The static gates run side by side. The host's
and the Linux container's `npm test` may run at the same time, each with its own database, Redis and broker;
unit runs before integration within each. Timed and racing reproductions run with no gate beside them.
Every wait has a time limit. A trial whose control is out of its usual range is void and run again.

**Finding ids are `L`:** L1 to L19 identity, L20 to L39 fork and API, L40 to L59 architecture, L60 to L79
queue and lifecycle, L80 to L99 platform security.

**Builds:** `ecc1c73b`; `217c5c8` for "before"; `a97307b` only for the private positive controls.
**Runtime:** Node 24.24.0, the newest official Node 24 on 2026-12-28, checked against `SHASUMS256.txt`.

**What the main thread does not read:** any earlier session's transcript or files under `.git/`; the window's
PR bodies and issue comments; its ADRs until the graders have reported.

**Known exposure, recorded and not prevented.** The main thread and every grader load the rules files and a
memory index that describe fixes of this window. All the agent definitions the graders use were edited in it.

**Options considered.** Splitting the architecture lane instead, since it has the most files: rejected, its
247 files are mostly tests and records, and its `src/` share is 24%. Splitting the window by commit: rejected,
several commits touch the same file. Sampling: rejected, "every file has a line" can be checked.

**Consequences.** Five Opus graders cost more than four. The ledger adds writing for each of them, and makes
an unread file visible.

## D-03 — Where results are recorded

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-28

**Decision.** Results go in the dated audit's § 4 by id and issue number. Earlier audits, the frozen register
and dated todos are untouched.

- **Before the pull request:** new P2 and P3 findings are filed as one issue a lane, labelled as
  `docs/reference/issue-tracker.md` says, so that the audit can cite them. An unfixed security hole goes to
  the owner and into a private draft advisory instead.
- **The pull request** closes #548. Claude commits, pushes and opens it, and reports its checks. The owner
  merges.
- **After the merge**, when the audit's path exists on `dev`: a comment citing it on each issue the run
  graded. An issue still open that the run confirms in full is closed; a closed one that the run finds open
  is named to the owner, who decides whether to reopen it.
- **J1, J2, K3 and the four draft advisories of the security audit** stay as they are. A note for each is
  handed to the owner, privately.
- **Nothing promotes `dev`.**

**Options considered.** Commenting before the merge: rejected, the link would point at a file `dev` does not
hold.

**Consequences.** The public record holds no detail of a private finding, so a reader sees its grade and not
what was measured.

## D-04 — The first Linux `npm test` failed for want of `jq`

- **Status:** Accepted (D-01 item 1 sends this reading to the owner)
- **Date:** 2026-12-28

**Context.** On the host, `npm test` passed on its first run. In the `node:24-bookworm` container the unit half
failed: 55 tests, all in `protect-files-hook.test.ts`, each with `jq: command not found`. `npm test` stops there,
so the integration half did not run. The image has no `jq`; GitHub's runners and this Mac do.

**Decision.** The cause is this run's container, which was not laid out like CI's in that one respect. `jq` was
installed and the whole command run again. The audit reports both runs. That a fresh machine without `jq` fails
`npm test`, and that no setup page names it, is a fact about the repository, and goes to the graders.

**Options considered.** Counting it as a failure of criterion 2: rejected, D-01 item 1 asks for a container like
CI's, and CI's has `jq`. Leaving the first run out: rejected, a fork can meet the same failure.

**Consequences.** Criterion 2 rests on the host's first run, the second Linux run and CI.

## D-05 — L45 is a P2 in a gated category, and the verdict's rule holds

- **Status:** Accepted
- **Date:** 2026-12-28

**Context.** The architecture grader filed L45 at P3: a fork that removes the example domain as the tutorial says
has to update some tests. The main thread ran the step. The migrations, the typecheck and the build pass; 11 unit
tests fail. Given that as a fact, the grader raised L45 to P2, because some of those tests fail without a word about
the example. The fork grader, whose item Genericness is, then took it from Pass to Partial.

**Decision.** Both grades stand. Category 11 scores 92%, above the 80% that ADR-001 asks. L45 is older than the
window, so the audit says that it was seen now and is not a regression. G24, which held the same item at Partial in
the last run, is closed: the tutorial's migration step works.

**Options considered.** Reading L45 as part of G24 and keeping G24 open: rejected, G24's bar was written before the
evidence, asks for the migrations, and is met.

**Consequences.** L20, the other new P2, lowers no item: its grader keeps input validation at Pass and says that a
stricter reading would not. Category 2 is not gated, so the verdict does not turn on it.

## D-06 — The contract gate fails now and then in this run's container, and the cause is the test tool

- **Status:** Accepted
- **Date:** 2026-12-28

**Context.** The contract gate first ran twice side by side: as CI runs it (exit 0), and with
`ENABLE_REDIS_INTEGRATION=true` (exit 1). In the second, every case passed and the tool said "No issues found".
D-01 item 11 is written for `npm test`; its rule for a failure is used here too. Two repeats, alone: 0, then 1. Seen
twice is a failure and not a flake, so CI's form was repeated as well: 1 and 0, then 1 and 0.

**Decision.** The audit reports all eight runs: 4 passed and 4 failed, 3 of 5 passing as CI runs it. The API answered
every request correctly in each. One failed run was traced: the test tool's generator stops with "Inconsistent results
from replaying a test case" before it sends anything, and the tool hides that message. On GitHub the job passed in
120 of 121 runs since 2026-12-23, and the one failure was a real mismatch. The fork grader makes it a finding, L31, at P3: it fails
closed, and it becomes a P2 if GitHub starts to show it.

**Options considered.** Reporting the first run alone, which passed as CI runs it: rejected, it would hide what the
repeats show. Counting it against ADR-001: rejected, the contract gate is not one of its six commands, and no answer of the API was
wrong.

**Consequences.** Q25 is closed: its own cause, the 429s, appeared in no run. Item 6 of the method asks for one round of
measurements a grader; the fork grader had two, because these came after its first.

## D-07 — The verdict is GOLD

- **Status:** Accepted (D-01 item 2 gives it)
- **Date:** 2026-12-28

**Context.** Every grader has given its final grades, and every bar of D-02 has a result.

**Decision.** GOLD, by D-01 item 2.

- **ADR-001 passes.** No P0. The six commands are green on the host, in Linux and in CI, with D-04's reading of the
  first Linux `npm test`. The gated categories score 83%, 100%, 100%, 100%, 92% and 92%. `LICENSE` and `.env.example`
  are there.
- **The nine GOLD conditions** are closed-confirmed.
- **No P1** was raised.
- **Open P2s, named:** Y64, L20 and L45. #236 and #237 are not graded.
- **G24, N6's fixed part and G2** are closed-confirmed. **N7** stays open: a waiting queue is in no metric, so its bar is
  missed, and its grader puts what is left at P3.

**Options considered.** GOLD WITH CAVEATS because of D-04: rejected unless the owner disagrees with that reading.
D-01 item 1 allows it when the cause lies outside the repository's code, and the same command passes on the host, in
CI and in the container once it has the tool that CI's has.

**Consequences.** The owner can overturn D-04. ADR-001 would then fail on criterion 2, and the verdict with it.
