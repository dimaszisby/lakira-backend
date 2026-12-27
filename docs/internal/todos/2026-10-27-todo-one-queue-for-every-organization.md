# Todo — one job queue serves every organization, with no per-organization budget

- **Status:** Closed by #242 (was register row B-97), branch `fix/242-bulk-jobs-leave-room-for-emails`
  ([ADR-0153](../../explanation/decisions/adr-0153-bulk-jobs-leave-slots-for-the-emails.md))
- **Created:** 2026-10-27
- **Owner:** unassigned
- **Origin:** N6 (P2) of `docs/internal/audits/saas-readiness/audit-2026-06-05.md` § 6.3, re-read
  on 2026-10-27 ([`audit-0605-reread`](../initiatives/audit-0605-reread/README.md))

---

## What

`src/shared/infrastructure/queue/topology.ts` declares one jobs exchange and one queue per job
type, shared by every organization. A publisher has no per-organization rate budget.

## Why it matters

One organization that enqueues many jobs (a bulk import, a dummy-data run) delays every other
organization's verification and reset emails behind it.

**Corrected on 2026-12-27:** the emails never waited in the same queue, since each kind of job has its own. They waited for the
worker's slots, which every queue shares: 11 s behind 80 test-data jobs, measured. Bulk jobs now leave two slots free.

## The decision

Whether a template should ship fairness at all, and how: a per-organization publish budget, a
priority for email jobs, or separate queues for interactive and bulk work. Effort ≤1w, per the run.

**Decided on 2026-12-27:** emails are protected, and bulk work is not shared fairly between organizations. The second is recorded in
[`known-gaps.md`](../../reference/known-gaps.md).
