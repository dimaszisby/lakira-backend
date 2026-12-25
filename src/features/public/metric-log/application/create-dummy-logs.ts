import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { MetricLogRepository } from "../domain/repositories/MetricLogRepository.js";

const TYPES: Array<"manual" | "automatic"> = ["manual", "automatic"];
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Writes `count` random logs of the last 30 days, in the caller's transaction: all of them or
 * none. The request writes them itself when the queue is off, and the worker otherwise; each
 * had a copy of this loop, and the request's ran with no transaction (#437 J49).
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
  for (let i = 0; i < count; i++) {
    await repo.create(
      {
        metricId,
        organizationId,
        logValue: Number((Math.random() * 100).toFixed(2)),
        loggedAt: new Date(
          Date.now() - Math.floor(Math.random() * 30) * DAY_MS,
        ),
        type: TYPES[Math.floor(Math.random() * TYPES.length)],
      },
      tx,
    );
  }
};
