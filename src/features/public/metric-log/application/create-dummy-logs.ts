import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { MetricLogRepository } from "../domain/repositories/MetricLogRepository.js";

const TYPES: Array<"manual" | "automatic"> = ["manual", "automatic"];
const PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Writes `count` random logs of the last 30 days, in the caller's transaction: all of them or
 * none. The request writes them itself when the queue is off, and the worker otherwise; each
 * had a copy of this loop, and the request's ran with no transaction (#437 J49).
 *
 * A metric holds one log per time, so each log draws its time from its own slice of the 30
 * days: two that drew the same one lost the whole batch (#575).
 */
export const createDummyLogs = async (
  repo: MetricLogRepository,
  {
    metricId,
    organizationId,
    count,
  }: { metricId: string; organizationId: string; count: number },
  tx: PersistenceTransaction,
): Promise<void> => {
  const now = Date.now();
  const slice = Math.floor(PERIOD_MS / count);
  for (let i = 0; i < count; i++) {
    await repo.create(
      {
        metricId,
        organizationId,
        logValue: Number((Math.random() * 100).toFixed(2)),
        loggedAt: new Date(now - i * slice - Math.floor(Math.random() * slice)),
        type: TYPES[Math.floor(Math.random() * TYPES.length)],
      },
      tx,
    );
  }
};
