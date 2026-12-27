import type http from "http";
import { flushTelemetry } from "@/telemetry/handle.js";
import { flushErrorReports } from "@/utils/error-report.js";
import logger, { flushLogs } from "@/utils/logger.js";

/**
 * Process shutdown with one deadline, run once (ADR-0076).
 *
 * The server and the worker each hand their steps to `createShutdown`. A
 * second signal, or an error thrown while the steps run, joins the run already
 * going instead of starting another that exits underneath it. Whatever the
 * steps wait on, the process exits by the deadline.
 */

/** The whole shutdown, steps and flush included. Under Render's 30 s. */
export const SHUTDOWN_TIMEOUT_MS = 25_000;

/** How long the server waits for open connections before closing them. */
export const HTTP_CLOSE_TIMEOUT_MS = 5_000;

/** How long the worker's consumers drain in-flight messages. */
export const WORKER_DRAIN_TIMEOUT_MS = 20_000;

/** The flush after the deadline has passed; the process exits either way. */
const DEADLINE_FLUSH_TIMEOUT_MS = 1_000;

/** How long the flush gives Sentry; past the deadline it is cut to the time above. */
export const ERROR_REPORT_FLUSH_MS = 2_000;

/** The same for traces and metrics, whose collector may be the thing that is down (ADR-0149). */
export const TELEMETRY_FLUSH_MS = 2_000;

/**
 * Sends what a process still holds before it exits: its logs, and what Sentry and telemetry
 * have queued, side by side, so none's failure loses the others (ADR-0103).
 */
export const flushLogsAndReports = async (): Promise<void> => {
  await Promise.allSettled([
    flushErrorReports(ERROR_REPORT_FLUSH_MS),
    flushTelemetry(TELEMETRY_FLUSH_MS),
    flushLogs(),
  ]);
};

/**
 * How a process stops. `clean`: it was asked to, and exits 0. `failed`: it can't go on, a
 * required Redis gone for good, but its state is sound, so its work in progress is finished
 * as on a clean stop. `crashed`: an error nothing caught, after which its state is unknown
 * and nothing is waited for. The last two exit 1, so the platform restarts it. The exit code
 * alone could not tell them apart, and a lost Redis cut off emails being sent (#425 K64).
 */
export type StopKind = "clean" | "failed" | "crashed";

interface ShutdownOptions {
  /** Prefix for the log lines, e.g. "SERVER". */
  label: string;
  /** Closes the process's resources. Receives the first call's kind. */
  steps: (kind: StopKind) => Promise<void>;
  timeoutMs?: number;
  exit?: (code: number) => void;
  flush?: () => Promise<void>;
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export const createShutdown = ({
  label,
  steps,
  timeoutMs = SHUTDOWN_TIMEOUT_MS,
  exit = (code) => process.exit(code),
  flush = flushLogsAndReports,
}: ShutdownOptions) => {
  let running: Promise<void> | null = null;
  let exitCode = 0;

  const run = async (kind: StopKind): Promise<void> => {
    const finished = (async () => {
      try {
        await steps(kind);
        logger.info(`[${label}] Cleanup completed. Exiting.`);
      } catch (error) {
        logger.error(`[${label}] Error during shutdown:`, error);
        exitCode = exitCode || 1;
      }
      // A failed flush loses log lines and reports, not the exit.
      await flush().catch(() => undefined);
      return true;
    })().catch(() => {
      // Only a throwing logger lands here.
      exitCode = exitCode || 1;
      return true;
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });

    // `finished` never rejects, so the race always settles.
    const inTime = await Promise.race([finished, deadline]);
    clearTimeout(timer);

    try {
      if (!inTime) {
        exitCode = exitCode || 1;
        logger.error(
          `[${label}] Shutdown did not finish within ${timeoutMs} ms; exiting.`,
        );
        await Promise.race([
          flush().catch(() => undefined),
          wait(DEADLINE_FLUSH_TIMEOUT_MS),
        ]);
      }
    } finally {
      exit(exitCode);
    }
  };

  return (reason: string, kind: StopKind = "clean"): Promise<void> => {
    // A crash during a graceful stop is not hidden by the stop's exit code.
    if (kind !== "clean") exitCode = 1;
    if (running) {
      logger.warn(`[${label}] Already shutting down (${reason}).`);
      return running;
    }
    logger.info(`[${label}] Received ${reason}, shutting down...`);
    running = run(kind);
    return running;
  };
};

/**
 * Closes `server`. A connection still open when `timeoutMs` passes is closed
 * rather than waited for, so this always resolves.
 */
export const closeHttpServer = (
  server: http.Server,
  timeoutMs = HTTP_CLOSE_TIMEOUT_MS,
): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => {
      logger.warn(
        `[SERVER] Connections still open after ${timeoutMs} ms; closing them.`,
      );
      server.closeAllConnections();
    }, timeoutMs);
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
  });
