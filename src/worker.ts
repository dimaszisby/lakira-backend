import { env } from "./config/envManager.js";
import logger, { flushLogs, logUnhandledRejection } from "./utils/logger.js";
import {
  connectRabbitMQ,
  disconnectRabbitMQ,
} from "./shared/infrastructure/queue/RabbitMQConnection.js";
import { RabbitMQConsumer } from "./shared/infrastructure/queue/RabbitMQConsumer.js";
import { ParkingDepthMonitor } from "./shared/infrastructure/queue/ParkingDepthMonitor.js";
import { JobSlots } from "./shared/infrastructure/queue/JobSlots.js";
import { QUEUES } from "./shared/infrastructure/queue/topology.js";
import { loadModels } from "./infrastructure/db/models.js";
import sequelize from "./config/db.js";
// example-domain:start
import { buildWiredMetricLogFeature } from "./composition/metric-log.js";
// example-domain:end
import { buildWiredAuthFeature } from "./composition/auth.js";
import { createShutdown, flushLogsAndReports } from "./utils/shutdown.js";
import { disconnectRedis } from "./utils/redis-client.js";
import { buildWorkerShutdownSteps } from "./worker-shutdown.js";
import { currentAppNameMismatch } from "./config/app-name.js";
import { warnWhenConnectionsAreInClearText } from "./config/connection-warnings.js";
import { observeDatabasePool } from "./telemetry/database-pool-metrics.js";
import { observeJobSlots } from "./telemetry/job-queue-metrics.js";
import { warnWhenTelemetryIsNotLoaded } from "./telemetry/handle.js";
import { initSentry } from "./utils/sentry-init.js";
import { reportError } from "./utils/error-report.js";

if (!env.RABBITMQ_ENABLED) {
  logger.error(
    "[WORKER] RABBITMQ_ENABLED is false. Set it to true to run the worker.",
  );
  // The line above is why it exits; flushed first, or it can be lost (audit X65).
  await flushLogs();
  process.exit(1);
}

// The API's settings and scrub hooks (ADR-0103): a parked job, a channel the broker
// refuses and a crash reached stdout only (audit 2026-11-14 Y62). Without Dedupe: a parked
// job is one event each, and a channel reports once per outage already.
initSentry({ processName: "worker", dedupe: false });

const workers: RabbitMQConsumer[] = [];
let parkingMonitor: ParkingDepthMonitor | null = null;

const startWorker = async (): Promise<void> => {
  logger.info("[WORKER] Starting...");
  // The queue names follow the app's name (app-name-review-leftovers D-03).
  const nameMismatch = currentAppNameMismatch();
  if (nameMismatch) {
    logger.warn(
      `[WORKER] APP_NAME "${nameMismatch.appName}" differs from the package name "${nameMismatch.packageName}"; the queues are named after "${nameMismatch.appName}"`,
      nameMismatch,
    );
  }

  warnWhenConnectionsAreInClearText(env, (message) => logger.warn(message));
  warnWhenTelemetryIsNotLoaded(env, (message) => logger.warn(message));
  observeDatabasePool(sequelize);

  loadModels();
  await sequelize.authenticate();
  logger.info("[WORKER] Database connected.");

  connectRabbitMQ();
  logger.info("[WORKER] RabbitMQ connection initiated.");

  // --- Consumers ---

  // Handlers come from the feature, wired as the HTTP server wires it (ADR-0056).
  // example-domain:start
  const { dummyLogsHandler } = buildWiredMetricLogFeature();
  // example-domain:end
  const {
    sendVerificationEmailHandler,
    sendPasswordResetEmailHandler,
    sendInviteEmailHandler,
    sendEmailChangeEmailHandler,
    sendAccountNoticeHandler,
  } = buildWiredAuthFeature();

  // One set of slots for every consumer: a job holds one connection for its
  // transaction (ADR-0077), so no more transactions run at once than the pool
  // holds (ADR-0100). A job frees its slot when its transaction settles, so an
  // email's send holds none, and a slow provider holds back no other queue's
  // jobs; its own queue waits once RABBITMQ_PREFETCH sends are open (ADR-0119).
  // Every consumer says whether its jobs are bulk, which leave some of the slots
  // free, so an organization's import does not hold up the emails (ADR-0153).
  const slots = new JobSlots(env.DB_POOL_MAX);
  observeJobSlots(slots);
  logger.info(
    `[WORKER] Running at most ${slots.size} job transactions at once (DB_POOL_MAX), at most ${slots.bulkSize} of them bulk.`,
  );

  workers.push(
    // example-domain:start
    // Test data: up to 1,000 rows a job, and a user can queue many.
    new RabbitMQConsumer({
      queue: QUEUES.METRIC_LOG_GENERATE_DUMMY,
      handler: (msg, context) => dummyLogsHandler.handle(msg, context),
      slots,
      bulk: true,
    }),
    // example-domain:end
    // The verification email (ADR-0067).
    new RabbitMQConsumer({
      queue: QUEUES.AUTH_SEND_VERIFICATION_EMAIL,
      handler: (msg, context) =>
        sendVerificationEmailHandler.handle(msg, context),
      slots,
      bulk: false,
    }),
    // The password-reset email (ADR-0069).
    new RabbitMQConsumer({
      queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL,
      handler: (msg, context) =>
        sendPasswordResetEmailHandler.handle(msg, context),
      slots,
      bulk: false,
    }),
    // The invite email (ADR-0070).
    new RabbitMQConsumer({
      queue: QUEUES.AUTH_SEND_INVITE_EMAIL,
      handler: (msg, context) => sendInviteEmailHandler.handle(msg, context),
      slots,
      bulk: false,
    }),
    // The email-change confirmation link (credential-changes D-05, ADR-0099).
    new RabbitMQConsumer({
      queue: QUEUES.AUTH_SEND_EMAIL_CHANGE_EMAIL,
      handler: (msg, context) =>
        sendEmailChangeEmailHandler.handle(msg, context),
      slots,
      bulk: false,
    }),
    // The account notices: an email change asked for, a password changed (D-05).
    new RabbitMQConsumer({
      queue: QUEUES.AUTH_SEND_ACCOUNT_NOTICE,
      handler: (msg, context) => sendAccountNoticeHandler.handle(msg, context),
      slots,
      bulk: false,
    }),
  );

  parkingMonitor = new ParkingDepthMonitor();

  logger.info("[WORKER] Ready. Waiting for messages.");
};

// Runs once, within one deadline, logs and Sentry's reports flushed before exit
// (ADR-0076). The drain is bounded so the closes after it still fit, and skipped
// after a crash.
const shutdown = createShutdown({
  label: "WORKER",
  steps: buildWorkerShutdownSteps(() => ({
    consumers: workers,
    parkingMonitor,
    disconnectRabbitMQ,
    disconnectRedis,
    closeDatabase: () => sequelize.close(),
  })),
});

// No `onRedisGivenUp`: the worker sends email without Redis, so losing it, required
// or not, never stops the worker, and the client keeps retrying (#447 H62, ADR-0142).

// Nothing awaits shutdown: it handles its own failure and ends the process.
["SIGTERM", "SIGINT"].forEach((signal) =>
  process.on(signal, () => {
    void shutdown(signal);
  }),
);

process.on("uncaughtException", (error) => {
  logger.error("[WORKER] Uncaught exception:", error);
  void shutdown("uncaughtException", "crashed");
});

process.on("unhandledRejection", (reason) => {
  logUnhandledRejection("[WORKER]", reason);
  void shutdown("unhandledRejection", "crashed");
});

startWorker().catch(async (error) => {
  logger.error("[WORKER] Failed to start:", error);
  // Handled here, so no integration captures it; a worker that cannot boot is reported.
  reportError(error, { phase: "startup" });
  await flushLogsAndReports();
  process.exit(1);
});
