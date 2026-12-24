/**
 * Starts work the caller does not wait for, after the response (ADR-0054). A failure is logged
 * and reported to Sentry (#425 K65), so the task lets it out: `label`, a fixed name, tags both,
 * and `meta`, ids only, goes to the log. Not durable: a crash loses it.
 * Satisfied by `runInBackground` (`src/utils/background-tasks.ts`), which shutdown waits for.
 */
export type RunInBackground = (
  label: string,
  task: () => Promise<unknown>,
  meta?: Record<string, unknown>,
) => void;
