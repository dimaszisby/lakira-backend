import type { SpanExporter } from "@opentelemetry/sdk-trace";
import logger from "@/utils/logger.js";

export type Signal = "traces" | "metrics";

/** What an exporter reports of one batch, for either signal. */
type ExportResult = Parameters<Parameters<SpanExporter["export"]>[1]>[0];

const SUCCESS = 0;

/** The HTTP status or the socket's error code: enough to tell a wrong key from a wrong address. */
const reasonOf = (error: Error | undefined): string => {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === "string" || typeof code === "number"
    ? String(code)
    : (error?.name ?? "unknown");
};

/**
 * Says once that the collector stopped taking data, and once that it takes it again (ADR-0149).
 * An export runs every few seconds, so a line for each failure would bury the app's own.
 * The error's message is left out: it can hold what the collector answered.
 */
export const createExportHealth = () => {
  const failing = new Set<Signal>();
  return (signal: Signal, result: ExportResult): void => {
    const wasFailing = failing.size > 0;
    if (result.code === SUCCESS) {
      if (failing.delete(signal) && failing.size === 0) {
        logger.info("[TELEMETRY] The collector is taking data again.");
      }
      return;
    }
    failing.add(signal);
    if (!wasFailing) {
      logger.warn(
        `[TELEMETRY] The collector is not taking data (${reasonOf(result.error)}). The app is not affected; traces and metrics are lost until it does.`,
        { signal, reason: reasonOf(result.error) },
      );
    }
  };
};

export type ReportExport = ReturnType<typeof createExportHealth>;
