import { env } from "./config/envManager.js";
import http from "http";
import logger, { logUnhandledRejection } from "@/utils/logger.js";
import { APP_NAME, currentAppNameMismatch } from "@/config/app-name.js";
import { warnWhenConnectionsAreInClearText } from "@/config/connection-warnings.js";
import { observeDatabasePool } from "@/telemetry/database-pool-metrics.js";
import {
  isTelemetryRunning,
  warnWhenTelemetryIsNotLoaded,
} from "@/telemetry/handle.js";
import { observeJobQueues } from "@/telemetry/job-queue-metrics.js";

// The app and its features: every feature built once, here, and handed to its
// router (ADR-0072). Importing a feature constructs nothing (ADR-0045).
import { createApp } from "./app.js";
import { buildWiredFeatures } from "./composition/features.js";

// Other Setup
import { disconnectRedis, onRedisGivenUp } from "./utils/redis-client.js";
import {
  connectRabbitMQ,
  disconnectRabbitMQ,
} from "./shared/infrastructure/queue/RabbitMQConnection.js";
import { RabbitMQPublisher } from "./shared/infrastructure/queue/RabbitMQPublisher.js";
import { QueueDepthMonitor } from "./shared/infrastructure/queue/QueueDepthMonitor.js";
import sequelize from "./config/db.js";
import { loadModels } from "./infrastructure/db/models.js";
import { attachClientErrorHandler } from "@/shared/middleware/client-error.js";
import * as Sentry from "@sentry/node";
import { initSentry } from "./utils/sentry-init.js";
import { reportError } from "./utils/error-report.js";
import { createShutdown, flushLogsAndReports } from "./utils/shutdown.js";
import { buildServerShutdownSteps } from "./server-shutdown.js";

// One publisher for every feature that queues work.
const messageQueue = env.RABBITMQ_ENABLED ? new RabbitMQPublisher() : undefined;
const features = buildWiredFeatures({ messageQueue });

// The settings are initSentry's, shared with the worker (ADR-0103). One capture path for a
// server error: errorHandler's, which knows a domain error is a 4xx. The integration would
// capture at the throw, before that handler runs, and send an error with no status code as a
// 5xx (sentry-11-data-collection D-04).
initSentry({
  processName: "api",
  integrations: [Sentry.expressIntegration({ shouldHandleError: false })],
});

/**
 * * App Entry
 * Execution Flow:
 *  1. Load Env
 *  2. Initializes Middlewares
 *  3. Initializes Routes
 *  4. Initialize Global Error handler
 *  5. Start the server based on config/prompt
 */

// Importing this module opens no connection: startServer checks the database
// before it listens, and jest.setup.ts in its beforeAll. A check started here
// was awaited by nothing, and outlived a test file whose hooks never ran
// (npm-audit-findings D-08).
if (env.SKIP_DB_LIFECYCLE) {
  logger.info(
    "[SERVER] SKIP_DB_LIFECYCLE enabled — skipping initial DB bootstrap.",
  );
} else {
  loadModels();
}

// * Environment Variables

const app = createApp(features);

// HTTP Server Reference
let server: http.Server | null = null;
let queueMonitor: QueueDepthMonitor | null = null;

const startServer = async () => {
  try {
    const isTestEnv = env.NODE_ENV === "test";
    if (isTestEnv && !env.ALLOW_TEST_HTTP_SERVER) {
      logger.info(
        "[SERVER] Running in test environment with ALLOW_TEST_HTTP_SERVER=false. Server bootstrap skipped.",
      );
      return;
    }

    warnWhenConnectionsAreInClearText(env, (message) => logger.warn(message));
    warnWhenTelemetryIsNotLoaded(env, (message) => logger.warn(message));
    observeDatabasePool(sequelize);

    // Authenticate database connection
    await sequelize.authenticate();
    logger.info("[SERVER] Database connection established successfully.");

    if (env.RABBITMQ_ENABLED) {
      connectRabbitMQ();
      logger.info("[SERVER] RabbitMQ connection initiated.");
      // Only the metrics read it, so without them it would ask the broker for nothing.
      if (isTelemetryRunning()) {
        const monitor = new QueueDepthMonitor();
        observeJobQueues(() => monitor.readings);
        queueMonitor = monitor;
      }
    }

    // Start HTTP Server
    const PORT = env.PORT || 5000;
    server = app.listen(PORT, () => {
      logger.info(`[SERVER] ${APP_NAME} running on port ${PORT}`);
      // A set APP_NAME wins, so one copied from another app goes unnoticed
      // otherwise (app-name-review-leftovers D-03).
      const nameMismatch = currentAppNameMismatch();
      if (nameMismatch) {
        logger.warn(
          `[SERVER] APP_NAME "${nameMismatch.appName}" differs from the package name "${nameMismatch.packageName}"; the app runs as "${nameMismatch.appName}"`,
          nameMismatch,
        );
      }
      // What every per-IP limiter's req.ip depends on (register-rate-limiter D-05).
      // In the message too: the development console prints no metadata.
      const trustProxyHops: unknown = app.get("trust proxy");
      logger.info(`[SERVER] Trusting ${String(trustProxyHops)} proxy hop(s)`, {
        trustProxyHops,
      });
    });
    attachClientErrorHandler(server);
  } catch (error) {
    logger.error("[SERVER ERROR] Server initialization failed:", error);
    // Handled here, so no integration captures it; an API that cannot start is reported,
    // as the worker is (#457, ADR-0103).
    reportError(error, { phase: "startup" });
    // The line above is why it exits; flushed first, or it can be lost (audit X65).
    await flushLogsAndReports();
    process.exit(1);
  }
};

/**
 * Graceful Shutdown Handling
 * - Capture SIGINT & SIGTERM (Docker, PM2, Kubernetes)
 * - Close the HTTP server, cutting connections still open at the bound
 * - Drain background tasks, unless the process crashed (ADR-0054)
 * - Close DB, Redis and RabbitMQ connections
 * Runs once, within one deadline, logs flushed before exit (ADR-0076).
 */
const shutdown = createShutdown({
  label: "SERVER",
  steps: buildServerShutdownSteps(() => ({
    server,
    closeDatabase: () => sequelize.close(),
    disconnectRedis,
    queueMonitor,
    disconnectRabbitMQ: env.RABBITMQ_ENABLED ? disconnectRabbitMQ : null,
  })),
});

// Handle termination signals. Nothing awaits shutdown: it handles its own
// failure and ends the process.
// A required Redis gone for good stops the API through its shutdown, not a bare
// exit, so it drains and flushes its logs first (#319 Y67, #425 K64).
onRedisGivenUp(() => {
  void shutdown("redisUnavailable", "failed");
});

["SIGTERM", "SIGINT"].forEach((signal) =>
  process.on(signal, () => {
    void shutdown(signal);
  }),
);

// Handle uncaught exceptions and promise rejections
process.on("uncaughtException", (error) => {
  logger.error("[SERVER ERROR] Uncaught Exception:", error);
  void shutdown("Uncaught Exception", "crashed");
});

process.on("unhandledRejection", (reason) => {
  logUnhandledRejection("[SERVER ERROR]", reason);
  void shutdown("Unhandled Rejection", "crashed");
});

// Nothing awaits it: it catches its own failure and exits.
void startServer();

export default app;
