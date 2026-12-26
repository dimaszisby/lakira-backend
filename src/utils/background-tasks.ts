import { reportError } from "@/utils/error-report.js";
import logger, {
  loggableErrorMessage,
  loggableErrorStack,
} from "@/utils/logger.js";

/**
 * Work that can outlive its request (ADR-0054): started after the response is
 * sent, or still running when shutdown cuts the connection.
 *
 * A bare promise outlives the request with nothing able to wait for it:
 * shutdown closes the database underneath it, and the next integration test
 * truncates the tables it is writing to. Everything registered here can be
 * awaited with `drainBackgroundTasks`.
 */

/** How long shutdown waits for background work before closing connections. */
export const SHUTDOWN_DRAIN_TIMEOUT_MS = 10_000;

const pending = new Map<Promise<void>, string>();

/** Keeps `settling`, which never rejects, in `pending` until it settles. */
const track = (label: string, settling: Promise<void>): void => {
  const tracked: Promise<void> = settling.finally(() => {
    pending.delete(tracked);
  });
  pending.set(tracked, label);
};

/**
 * Starts `task` without making the caller wait for it. A rejection or a
 * synchronous throw is logged with `label` and `meta`, and never propagates. It is
 * reported to Sentry too, tagged with `label` alone: no caller is left to see it, and
 * a lost email reached stdout only (#425 K65). So `label` is a fixed name, never input,
 * and a task that handles its own failure swallows the report.
 */
export const runInBackground = (
  label: string,
  task: () => Promise<unknown>,
  meta: Record<string, unknown> = {},
): void => {
  let started: Promise<unknown>;
  try {
    started = task();
  } catch (error) {
    started = Promise.reject(error);
  }

  track(
    label,
    started
      .then(
        () => undefined,
        (error: unknown) => {
          // First, so a throwing logger loses the line and not the report.
          reportError(error, { task: label });
          // The message carries the detail: the development format prints no
          // metadata. Masked, as the error itself is below (log-and-ci-leaks D-01).
          logger.error(
            `[BACKGROUND] Task failed: ${label}: ${loggableErrorMessage(error)}`,
            { ...meta, error, stack: loggableErrorStack(error) },
          );
        },
      )
      // A throwing logger must not turn into an unhandled rejection.
      .catch(() => undefined),
  );
};

/**
 * Runs `task` for a caller that waits for it, and lets a drain wait for it too.
 * Shutdown cuts a connection still open at its bound while the handler runs on, so a
 * route that sends an email before it answers runs that work here (#392 Q60). The
 * caller gets the task's result, or its error, which nothing here logs.
 */
export const runInRequest = async <T>(
  label: string,
  task: () => Promise<T>,
): Promise<T> => {
  const started = task();
  track(
    label,
    started.then(
      () => undefined,
      () => undefined,
    ),
  );
  return started;
};

export const pendingBackgroundTaskCount = (): number => pending.size;

/**
 * Resolves once no task registered here is pending, including any started while
 * draining. With `timeoutMs`, gives up at the deadline, warns with the labels
 * still pending, and resolves with how many it left running. Those stay
 * tracked, so a later drain still waits for them.
 */
export const drainBackgroundTasks = async (
  timeoutMs?: number,
): Promise<number> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const deadline =
    timeoutMs === undefined
      ? undefined
      : new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            resolve();
          }, timeoutMs);
        });

  try {
    while (pending.size > 0 && !timedOut) {
      const settled = Promise.all(pending.keys());
      await (deadline ? Promise.race([settled, deadline]) : settled);
    }
  } finally {
    clearTimeout(timer);
  }

  if (pending.size > 0) {
    const labels = [...pending.values()];
    // Labels are in the message too: the development format prints no metadata.
    logger.warn(
      `[BACKGROUND] Drain timeout — abandoning: ${labels.join(", ")}`,
      { pending: labels },
    );
  }
  return pending.size;
};
