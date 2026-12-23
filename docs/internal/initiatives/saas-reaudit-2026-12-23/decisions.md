# SaaS re-audit, dated run of 2026-12-23 — Decisions Log

`D-NN` entries scoped to this kit. ADR numbers without four digits (ADR-001, ADR-002, ADR-008, ADR-012,
ADR-013) refer to `docs/internal/audits/saas-readiness/decisions.md`, not the global registry. "The last
run" is `audit-2026-12-22.md` and its kit, `saas-reaudit-2026-12-22`.

---

## D-01 — The verdict rule, fixed before the evidence

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-23

**Context.** The last run gave NOT FORK-READY for `a97307b`: ADR-001 criterion 3 failed on category 1, at
75%, with J2 (P2) open. A fix for J2 is merged and no run has confirmed it. ADR-013 now defines Pass,
Partial, Missing and N/A, and the audit `README.md` defines P2 and P3. When this was written the main
thread had read the rules files and `CLAUDE.md`, which describe this window's fixes; the bodies of #456,
#376, #417, #457, #458, #445 to #447, #316 and #254; the window's commit subjects, file counts per folder
and ADR titles; the last run's record; and the two advisories. It had not read the window's `src/`
changes, the text of its ADRs or its pull request bodies.

**Decision.**

1. **ADR-001** is evaluated criterion by criterion. Its six commands run on Node 24 after a clean
   `npm ci`, on the host and in a `node:24-bookworm` container laid out like CI's integration job. Green
   on both passes criterion 2. A failure on either fails it, unless the main thread reproduces a cause
   outside the repository's code; that reading goes to the owner.
2. **Outcomes, in this order:**
   1. any ADR-001 criterion fails: **NOT FORK-READY**, naming it;
   2. ADR-001 passes, every GOLD condition is closed-confirmed and no P1 stands unrefuted: **GOLD**,
      naming every open P2, and the P3s by issue;
   3. otherwise **GOLD WITH CAVEATS**, naming what blocks.
3. **The GOLD conditions are the last run's nine:** C1 to C6, S1 and S2, read against the routes ADR-012
   names (C1 by the fork run), and X62. All nine were closed-confirmed, so each is a regression read. X60,
   Q1, Z1, K3, J60 to J64 and #430 are regression reads too; one found open is a new finding at its
   grader's severity. A caveat graded open-progressed on its whole purpose with every named route closed
   counts as closed.
4. **J2 and J1** are each closed-confirmed only if the security grader finds it closed **and** every bar
   set for it is met. The bars were written before this entry, in a private file whose SHA-256 is
   `72c13a29cf399c01f386bb0afc6e25a82419f2bb2da3d1a7427124d1f1f5e3b8`. Each bar has a positive control:
   the same script must show the defect on `a97307b`, or the run is void.
   - Neither is a GOLD condition. J2 acts through the scorecard: a J2 not closed-confirmed is an open P2,
     and the item it defeated is Partial under ADR-013, so category 1 is at 75% at most and ADR-001 fails.
     Only its grader, given the numbers as facts, may lower what is left of it to P3.
   - The public record gives their id, severity and grade, and nothing else.
5. **#376's items are graded as fixes**, each told to the queue grader as its claim. One is
   closed-confirmed when the grader finds it closed **and** its bar is met in three trials beside a
   control. Where the change records an item as accepted instead of fixing it, it is graded **accepted**
   if the record says so and the code does what the record says: neither open nor closed, and named.
   - **Z60** (the claim: an in-request invite fallback that fails deletes the invite outside any
     transaction, racing the worker's run of the same message, and the invitee can get a dead link). The
     broker takes the publish and its confirm never reaches the API, a worker is running, and the mail
     stand-in refuses the API's own send. Every invite link the stand-in accepts opens an invite that can
     be accepted (2xx), and inviting the same address again answers 2xx. The control lets the confirm
     through. `a97307b` must show a dead link at least once in 30 trials; if it does not, Z60 is graded by
     reading and the audit says so.
   - **Z61** (the claim: the Jest setup listens on a fixed port with no error listener, and a held port
     ends the suite through the server's crash handler). With that port held by another process, one unit
     and one integration suite each finish and report their tests, or stop with an error naming the port.
     Neither ends through the crash handler.
   - **Z62** (the claim: the worker's retry publish ignores whether its channel is up, so while the channel
     reopens a retryable job waits 3 s and is parked). The channel a retry goes out on is closed by the
     broker while a job is failing retryably, or its connection is, if the broker cannot close one alone.
     The parking queue stays empty, the job runs again and its email reaches the stand-in. The control is
     the same failure with the channel open.
   - **Y62's rest** (nothing reads the parking queue's depth, and the Redis give-up exit reports nowhere).
     With one message parked, whatever the grader names as the reader reports a depth of 1. With
     `REDIS_REQUIRED=true` and Redis stopped past the retry budget, the API and the worker each send one
     event to a local Sentry listener before they exit.
   - **#252's rest** (the queue suites consume the real queue names on the shared default vhost, so a
     worker on the same broker can take a test's message). With a worker consuming that vhost, the queue
     suites pass three times and the worker receives none of their messages. The control: the same worker
     does receive a message published to its own queue.
   - **B-85's rest** (`fork-smoke.yml` runs `npm test` again on the events the main pipeline runs it on).
     By reading the workflows, and by the runs GitHub lists for `217c5c8`.
6. **The scorecard uses ADR-013's grades**, copied into every prompt word for word with the severity tags
   of the audit `README.md`. An item marked Partial names the missing part or the finding.
   - If a grade contradicts ADR-013 on its face (Partial with only P3s named, or Pass on an item that an
     open P2 defeats), the main thread sends the rule back to its grader once. The grader's answer stands.
   - An item whose grade moves from the last run's with no change to the code under it is listed as moved
     by ADR-013.
   - Where the bar is close, known now: category 1 can score 83% at most and fails with any item Partial;
     the other gated categories pass with up to two (category 4 with three) and none Missing.
7. **A new finding:** a P0 fails ADR-001. A P1 the main thread reproduces, or cannot refute by
   reproduction, blocks GOLD. P2 and P3 are filed and named; they gate only through item 6. #457 and #458
   are known, and are not new findings.
8. **Who grades.** A grader's grade stands unless a reproduction refutes it. The main thread originates no
   grade and changes no severity; what it measures goes back to the grader as facts. Where a grader says
   closed and a bar is missed, the item is open.
9. **The test gate.** Green on the first run is green. A failure is run twice more: seen twice, it is a
   failure; seen once, it is recorded and gets a flake issue. A Jest worker killed for memory goes to the
   owner under item 1.
10. **The carried items** are graded and reported, and are not conditions. The run reopens no issue closed
    before the window. #417 is reported as waiting on the owner unless answered before the run ends.
11. **The open P2s a verdict names** are the graders' and the tracker's. Beside Y64 (#316), #238 and N7
    (#241), which the last run named, the tracker holds four more at P2: #242 and #266, which the queue
    grader grades, and #236 and #237, which are deployment settings the tree cannot show and are listed as
    not graded.

**Options considered.** Making J2 a tenth GOLD condition: rejected, ADR-013 already makes an open J2 fail
ADR-001, which is the stronger outcome. Bars without a positive control: rejected, a
script that cannot show the defect cannot show that it is gone. Publishing J1's and J2's bars:
rejected, a bar describes the defect; the hash fixes them as firmly. Counting an accepted item as closed:
rejected, the behaviour is still there and a fork should see it named.

**Consequences.** GOLD holds only if ADR-001 passes, the nine conditions hold and no P1 stands. With J2
confirmed, category 1 still has no margin: one new P2 that defeats a sign-in or session control gives NOT
FORK-READY again. A #376 item that is not confirmed does not change the verdict by itself.

## D-02 — Method

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-23

**Decision.** The last run's published method, with these points:

- **Evidence commit** `217c5c8` (#459), fixed on 2026-12-23 with its CI green. Later merges are outside the
  window.
- **Lanes**, four graders in parallel on Opus at high effort, the model and effort set in each call. Each
  also makes a fresh pass over the window's changes in its lane, looking for regressions:
  - `security-reviewer`: **J2 and J1**, from their advisories; the window's authentication changes and its
    migration; C5, C6, S1; Q1, Z1 and K3 as regression reads; J3 to J6 (#435), #422, #389; #238;
    categories 1 and 4.
  - `code-reviewer`, queue and lifecycle: **#376's items**; the window's queue, worker and shutdown
    changes; X62 and X60; J60 to J64 and #430 as regression reads; H62, H63, H70, H71 (#447); J66 to J69
    (#438); #425, #392; Y64 (#316), #242, #266; #417 as D-01 item 10 says; ADR-0127; categories 5 and 8.
  - `architecture-auditor`: C4; the window's rules files, agent files and `CLAUDE.md` against the code
    (#451, #454, ADR-0126); H40 to H44 (#446); J42 to J50 (#437); #424, #426, #391; X46's rest; the
    registry 0001 to 0127; categories 3, 9 and 10.
  - `code-reviewer`, fork and API: C1 by reading, C2, C3, S2; the window's changes to `docker-compose.yml`,
    the Jest setup and the reference pages; H20 to H22 (#445); J20 to J28 (#436); #421, #423, #410, #415,
    #416, #390, W7 (#403); categories 2, 6, 7 and 11.
  - An id a prompt misses goes back to its lane's grader, not to a fifth one or a main-thread reading.
- **Not graded, with the reason:** #443 is the last run's own record, and #455 is the rubric this run
  applies.
- **What a grader is told:** each claim in the words of the audit or issue that raised it, never its fix.
  It reads `CLAUDE.md` and `.claude/rules/` as claims; ignores `docs/internal/`, PR and issue text, git
  history and its memory; reads an ADR only after grading from the code; runs nothing; writes only its
  report, to this run's `graders/` folder, as it goes; does not write `.claude/agent-memory/`; lists its
  slips. The security grader puts J1 and J2 in a separate private report.
- **Before any grader starts**, a script shows every id above, ADR-013's table and the severity tags in
  the prompts.
- **A citation sweep** on Sonnet at medium effort checks every cited `path:line` and grades nothing.
- **Finding ids are `G`**, unused by every earlier run: G1 to G19 security, G20 to G39 fork and API, G40 to
  G59 architecture, G60 to G79 queue and lifecycle.
- **Two builds:** `217c5c8`, and `a97307b` for positive controls only. A finding that `a97307b` does not
  show is marked a regression.
- **Order.** What does not interfere runs side by side: the static gates together, and the graders, which
  only read, beside the gates. Unit and integration never run together. Reproductions run
  with no gate or build of this run beside them. Another session shares this machine, so each checks the
  load first, and a trial whose control is out of its usual range is void and run again.
- **Runtime:** the newest official Node 24, checked against `SHASUMS256.txt`; the host's own Node is 26.
- **What the main thread does not read:** the last run's evidence folder, scripts and prompts; any session
  transcript; the window's PR bodies and ADRs until the graders have reported.

**Known exposure, recorded and not prevented.** The main thread and every grader load the rules files, and
`security.md` describes this window's fixes; a memory index names earlier ones. All three agent
definitions the graders use were edited in the window (#451), so they run under prompts it changed. The
bodies of #457 and #458 say a little of how #376 was fixed.

**Options considered.** Grading from the main checkout: rejected, another session works there; this run has
its own worktree for the record and fresh clones for the evidence. Reusing the last run's scripts:
rejected, a harness fault would repeat unseen.

**Consequences.** Results compare with the last run by the method its audit states, not by shared code.

## D-03 — Where results are recorded

- **Status:** Accepted (approved by the owner in the plan)
- **Date:** 2026-12-23

**Decision.** Results go in the dated audit's § 4 by id and issue number. Earlier audits, the frozen
register and dated todos are untouched.

- **Before the pull request:** new P2 and P3 findings are filed as one issue a lane, with labels, so the
  audit can cite their numbers. A new security hole becomes a private draft advisory instead, and the
  public audit gives its id, severity and grade only.
- **The pull request** closes #456. Claude commits, pushes and opens it (ADR-0126); the owner merges.
- **After the merge**, when the audit's path exists on `dev`: a comment citing it on each graded issue, and
  a close on each open issue the run confirms in full. #376 is closed already, so it gets a comment, or a
  reopen the owner is asked about.
- **J1 and J2:** a note for each advisory is drafted in the private folder and handed to the owner, who
  edits, closes or publishes them. K3's advisory stays as it is.
- **Nothing promotes `dev`.** #444 stays the owner's.

**Options considered.** Leaving every filing to a script the owner runs, as the last run did: rejected,
ADR-0126 changed who commits, and the approval of this plan covers the filings named here. Commenting
before the merge: rejected, the link would point at a file `dev` does not hold.

**Consequences.** The public record holds no detail of J1 or J2, so a reader sees that they are graded and
not what was measured.

## D-04 — Z60 is graded by reading, with two measured contrasts beside it

- **Status:** Accepted (follows D-01 item 5; no change to the rule)
- **Date:** 2026-12-24

**Context.** The first Z60 runs measured nothing: the worker had finished before the API's fallback
began, so the API never tried the send that D-01 needs refused. The harness was changed to hold the
worker's deliveries until they meet the fallback. Then `a97307b` deleted the invite and sent no link in 30
of 30 trials, which is half of the claim. It never showed the other half, a link that is dead.

**Decision.** D-01 item 5 says what follows: without a dead link on `a97307b`, Z60 is graded by reading. The
grader found it closed. The measurements go in the audit as facts and not as a met bar: on `217c5c8` the
invite stayed, one link was sent and it was accepted, 30 of 30, and inviting again answered 201.

**Options considered.** Widening the harness until a dead link appears, for example with a provider that
accepts late and answers an error: rejected, that is another case than the one approved.

**Consequences.** Z60 is confirmed on its grader's reading alone. The two void runs are named in the
audit's § 3.

## D-05 — G1 is #415, and is not a new finding

- **Status:** Accepted (the grader's answer)
- **Date:** 2026-12-24

**Context.** The security grader raised G1, a lock cycle between confirming an email change and a token
job. Its prompt did not list #415, which the fork and API lane held. #415 names the same cycle.

**Decision.** Told the title of #415, the grader answered that G1 is nothing beyond it. G1 is withdrawn as a
new finding, and its measurement counts for #415: `deadlock detected` in three trials of three, in two
database sessions, not through the application.

**Options considered.** Filing G1 beside #415: rejected, one defect would have two issues.

**Consequences.** The id G1 is used and holds no finding. #415's comment gets the grader's two details:
the unique constraint on `users.email` is what makes the lock conflict, and an expired link that was never
used is enough to set it up.

## D-06 — G24 is P2, and lowers Genericness to Partial

- **Status:** Accepted (the grader's grade, on a measurement)
- **Date:** 2026-12-24

**Context.** The fork and API grader raised G24 as P3 and said it was the severity it was least sure of: the
fork tutorial lists the metric migrations to remove, and later migrations still alter their tables. The
main thread ran it: with those files gone, an empty database stops at `20260208174550` with `relation
"public.metrics" does not exist`; with every file kept, it migrates. The grader was given that and asked
to settle the severity by the audit `README.md`'s definitions.

**Decision.** The grader's: P2, a real effect a fork reaches by following the page. It defeats part of what
Genericness names, that domain code is cleanly separable from the base, so that item is Partial and
category 11 scores 92%.

**Options considered.** Keeping P3 because the failure is loud, local and early: the grader rejected it,
neither definition asks how easy a defect is to notice. Reading "domain code" as source files only, which
would leave the item Pass: the grader names it as the owner's to choose. Either way category 11 is over 80%.

**Consequences.** By D-01 items 2 and 7 a P2 does not hold back GOLD on its own; the verdict names it. The
defect is older than the window, so earlier runs' fork dry-runs missed it: they never removed the domain.

## D-07 — The verdict is GOLD

- **Status:** Accepted (it follows from D-01, which the owner approved before any evidence)
- **Date:** 2026-12-24

**Context.** All 65 items are graded, the fork ran every printed step with exit 0, and D-01's bars were met.
**Decision.** GOLD, by D-01 item 2: ADR-001 passes on its four criteria (category 1 at 83%, category 11 at
92%), C1 to C6, S1, S2 and X62 are closed-confirmed, and no P1 stands. The verdict names the open P2s: G24
(#460), Y64 (#316), #238, N7 (#241), N6 (#242) and #266, with #236 and #237 listed and not graded.
**Options considered.** None was open: D-01 leaves no choice once the grades are in. What it rests on is
recorded instead. Category 11 would score 75% if the two items the last run marked Partial on open P3s were
Partial still. ADR-013, accepted before this run, says that P3s do not lower an item.
**Consequences.** The base can be recommended at `217c5c8`. A new P2 in a category-1 control, or two
more Partials in category 11, fails ADR-001 again.
