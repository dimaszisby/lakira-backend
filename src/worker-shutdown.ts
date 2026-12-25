import logger from "@/utils/logger.js";
import { WORKER_DRAIN_TIMEOUT_MS, type StopKind } from "@/utils/shutdown.js";

/** What the worker opens, and so closes. */
export type WorkerResources = {
  consumers: Array<{ close: (drainTimeoutMs?: number) => Promise<void> }>;
  parkingMonitor: { close: () => Promise<void> } | null;
  disconnectRabbitMQ: () => Promise<void>;
  /** Opened on import by the auth feature, for the login lockout (audit 2026-10-20 X66). */
  disconnectRedis: () => Promise<void>;
  closeDatabase: () => Promise<void>;
};

/**
 * The worker's shutdown steps, for `createShutdown` (ADR-0076). Read lazily: the consumers
 * exist only once the worker has started.
 *
 * The consumers drain, within a bound that leaves the closes after them inside the deadline,
 * also when a required Redis is gone for good: the jobs in progress are sound (#425 K64).
 * After a crash they close without draining, as the server skips its drain: the
 * process state is unknown, unacked messages return to the queue, and a job that had committed
 * is absorbed by the dedup on redelivery (queue-failure-paths D-04, ADR-0080; audit X67). An
 * email job that had committed but not finished its send left its record pending: the
 * redelivery is retried until the send's bound passes, then runs the job again (ADR-0108).
 */
export const buildWorkerShutdownSteps =
  (resources: () => WorkerResources) =>
  async (kind: StopKind): Promise<void> => {
    const {
      consumers,
      parkingMonitor,
      disconnectRabbitMQ,
      disconnectRedis,
      closeDatabase,
    } = resources();
    const drainTimeoutMs = kind === "crashed" ? 0 : WORKER_DRAIN_TIMEOUT_MS;

    await Promise.all(consumers.map((c) => c.close(drainTimeoutMs)));
    logger.info(
      drainTimeoutMs > 0
        ? "[WORKER] All consumers drained."
        : "[WORKER] All consumers closed without draining.",
    );

    await parkingMonitor?.close();

    await disconnectRabbitMQ();
    logger.info("[WORKER] RabbitMQ disconnected.");

    await disconnectRedis();

    await closeDatabase();
    logger.info("[WORKER] Database disconnected.");
  };
