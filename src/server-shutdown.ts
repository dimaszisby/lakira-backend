import type http from "http";
import logger from "@/utils/logger.js";
import {
  SHUTDOWN_DRAIN_TIMEOUT_MS,
  drainBackgroundTasks,
  pendingBackgroundTaskCount,
} from "@/utils/background-tasks.js";
import { closeHttpServer, type StopKind } from "@/utils/shutdown.js";

/** What the API opens, and so closes. */
export type ServerResources = {
  /** Null until it listens. */
  server: http.Server | null;
  closeDatabase: () => Promise<void>;
  disconnectRedis: () => Promise<void>;
  /** Null with the queue or telemetry off (#561). */
  queueMonitor: { close: () => Promise<void> } | null;
  /** Null with the queue off. */
  disconnectRabbitMQ: (() => Promise<void>) | null;
};

/**
 * The API's shutdown steps, for `createShutdown` (ADR-0076). Read lazily: the server exists
 * only once it listens.
 *
 * Work started after a response, and a request still sending an email (#392 Q60), finishes
 * while its connections are open (ADR-0054). Not after a crash: the process state is
 * unknown, so it exits promptly.
 */
export const buildServerShutdownSteps =
  (resources: () => ServerResources) =>
  async (kind: StopKind): Promise<void> => {
    const {
      server,
      closeDatabase,
      disconnectRedis,
      queueMonitor,
      disconnectRabbitMQ,
    } = resources();

    if (server) {
      logger.info("[SERVER] Closing HTTP server...");
      await closeHttpServer(server);
    }

    if (kind !== "crashed") {
      const pendingTasks = pendingBackgroundTaskCount();
      if (pendingTasks > 0) {
        logger.info(
          `[SERVER] Waiting for ${pendingTasks} background task(s)...`,
        );
      }
      await drainBackgroundTasks(SHUTDOWN_DRAIN_TIMEOUT_MS);
    }

    logger.info("[SERVER] Closing database connection...");
    await closeDatabase();

    logger.info("[SERVER] Closing Redis connection...");
    await disconnectRedis();

    // Before the connection, whose loss would clear its last reading.
    await queueMonitor?.close();

    if (disconnectRabbitMQ) {
      logger.info("[SERVER] Closing RabbitMQ connection...");
      await disconnectRabbitMQ();
    }
  };
