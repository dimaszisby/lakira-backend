import path from "node:path";
import { env } from "./config/envManager.js";
import { markPreloaded } from "./telemetry/handle.js";
import logger from "./utils/logger.js";

/**
 * Loaded by `node --import`, before the entry point (ADR-0149). OpenTelemetry instruments a
 * library as it is loaded, so started any later it misses Express's routes.
 *
 * With no address, no OpenTelemetry SDK is loaded: that is what the dynamic import is for, and
 * why this file has a named exemption in eslint.config.mjs. Import nothing here that loads
 * Express, Redis or the queue's client, or they are loaded before they can be instrumented.
 */
markPreloaded();

if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  try {
    const { startTelemetry } = await import("./telemetry/start.js");
    startTelemetry({
      endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
      headers: env.OTEL_EXPORTER_OTLP_HEADERS,
      sampleRate: env.OTEL_TRACES_SAMPLER_ARG,
      processName:
        path.parse(process.argv[1] ?? "").name === "worker" ? "worker" : "api",
      environment: env.NODE_ENV,
      release: env.APP_RELEASE,
    });
  } catch (error) {
    // The app is worth more than its measurements.
    logger.error("[TELEMETRY] Could not start; the app runs without it.", {
      error,
    });
  }
}
