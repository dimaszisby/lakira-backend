import type { Env } from "@/config/zodEnv.js";

/**
 * What the app knows of its telemetry: whether it runs, and how to send what it still holds.
 * It loads no OpenTelemetry SDK, so the app can import it with telemetry off (ADR-0149).
 */
let preloaded = false;
let flushAll: (() => Promise<unknown>) | undefined;

export const markPreloaded = (): void => {
  preloaded = true;
};

export const setTelemetryRunning = (flush: () => Promise<unknown>): void => {
  flushAll = flush;
};

export const isTelemetryRunning = (): boolean => flushAll !== undefined;

/** Sends what telemetry still holds, within `timeoutMs`; resolves either way. */
export const flushTelemetry = async (timeoutMs: number): Promise<void> => {
  if (!flushAll) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  // A collector that is down rejects the flush. The warning about it is already logged.
  await Promise.race([flushAll().catch(() => undefined), deadline]);
  clearTimeout(timer);
};

/**
 * An address with no preload would send nothing and say nothing: a start command that lost its
 * `--import`, on a platform that keeps its own copy of one.
 */
export const warnWhenTelemetryIsNotLoaded = (
  env: Pick<Env, "OTEL_EXPORTER_OTLP_ENDPOINT">,
  warn: (message: string) => void,
): void => {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT || preloaded) return;
  warn(
    "[TELEMETRY] OTEL_EXPORTER_OTLP_ENDPOINT is set, but no traces or metrics are sent: this process was started without `--import ./dist/instrument.js`. Start it with the npm script, or add that to the command.",
  );
};
