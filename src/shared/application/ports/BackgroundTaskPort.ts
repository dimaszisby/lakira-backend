/**
 * Starts work the caller does not wait for, after the response (ADR-0054). `label` names it
 * in the logs, and `meta`, ids only, is logged if it fails. Not durable: a crash loses it.
 * Satisfied by `runInBackground` (`src/utils/background-tasks.ts`), which shutdown waits for.
 */
export type RunInBackground = (
  label: string,
  task: () => Promise<unknown>,
  meta?: Record<string, unknown>,
) => void;
