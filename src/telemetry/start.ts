import { context, metrics, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { AmqplibInstrumentation } from "@opentelemetry/instrumentation-amqplib";
import {
  ExpressInstrumentation,
  ExpressLayerType,
} from "@opentelemetry/instrumentation-express";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { PgInstrumentation } from "@opentelemetry/instrumentation-pg";
import { RedisInstrumentation } from "@opentelemetry/instrumentation-redis";
import { RuntimeNodeInstrumentation } from "@opentelemetry/instrumentation-runtime-node";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  AggregationTemporality,
  MeterProvider,
  PeriodicExportingMetricReader,
  type PushMetricExporter,
} from "@opentelemetry/sdk-metrics";
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import {
  register,
  supportsSyncHooks,
} from "import-in-the-middle/register-hooks.mjs";
import { randomUUID } from "node:crypto";
import { APP_SHORT_NAME } from "@/config/app-name.js";
import { isProbePath } from "@/shared/constants/probe-paths.js";
import logger from "@/utils/logger.js";
import { createExportHealth, type ReportExport } from "./export-health.js";
import { setTelemetryRunning } from "./handle.js";
import { METRIC_VIEWS } from "./metric-views.js";
import { createScrubbingExporter } from "./scrubbing-exporter.js";

// The packages this app imports, not requires. Node loads those without calling `require`, so
// they are reached through a hook on the module loader. `pg` is required, by Sequelize.
const IMPORTED_PACKAGES = ["express", "redis", "amqplib"];

const EXPORT_TIMEOUT_MS = 10_000;
// Once a minute is what a backend's free tier counts on. While developing, a change should show.
const METRIC_INTERVAL_MS = 60_000;
const METRIC_INTERVAL_DEVELOPMENT_MS = 10_000;

export interface TelemetryOptions {
  /** The base address; each signal's own path is added to it. */
  endpoint: string;
  headers?: Record<string, string>;
  /** The share of requests traced, 0 to 1. Metrics count every one. */
  sampleRate: number;
  processName: "api" | "worker";
  environment: string;
  release: string;
}

const reportingMetricExporter = (
  exporter: OTLPMetricExporter,
  report: ReportExport,
): PushMetricExporter => ({
  export: (batch, done) =>
    exporter.export(batch, (result) => {
      report("metrics", result);
      done(result);
    }),
  forceFlush: () => exporter.forceFlush(),
  shutdown: () => exporter.shutdown(),
  selectAggregation: (type) => exporter.selectAggregation(type),
  selectAggregationTemporality: (type) =>
    exporter.selectAggregationTemporality(type),
});

/**
 * Starts traces and metrics, sent over OTLP to one address (ADR-0149). Called once, by
 * `src/instrument.ts`, before the app is loaded.
 *
 * Nothing here takes anything from a caller (ADR-0150): no propagator is registered, so an
 * incoming `traceparent` is not read and none is sent. To join a frontend's traces, register one
 * and decide whom to trust with it.
 */
export const startTelemetry = (options: TelemetryOptions): void => {
  if (!supportsSyncHooks()) {
    logger.warn(
      `[TELEMETRY] Off: it needs Node 24.11.1 or later, and this is ${process.version}.`,
    );
    return;
  }

  const { endpoint, headers, environment } = options;
  const report = createExportHealth();
  const exporterTo = (signal: "traces" | "metrics") => ({
    url: `${endpoint}/v1/${signal}`,
    headers,
    timeoutMillis: EXPORT_TIMEOUT_MS,
  });
  const resource = resourceFromAttributes({
    "service.name": `${APP_SHORT_NAME}-${options.processName}`,
    "service.version": options.release,
    // Two processes that count the same thing need a name each, or one's count hides the other's.
    "service.instance.id": randomUUID(),
    "deployment.environment.name": environment,
  });

  const tracerProvider = new TracerProvider({
    resource,
    sampler: new ParentBasedSampler({
      root: new TraceIdRatioBasedSampler(options.sampleRate),
    }),
    spanProcessors: [
      new BatchSpanProcessor({
        exporter: createScrubbingExporter(
          new OTLPTraceExporter(exporterTo("traces")),
          report,
        ),
      }),
    ],
  });
  const meterProvider = new MeterProvider({
    resource,
    views: METRIC_VIEWS,
    readers: [
      new PeriodicExportingMetricReader({
        exporter: reportingMetricExporter(
          new OTLPMetricExporter({
            ...exporterTo("metrics"),
            temporalityPreference: AggregationTemporality.CUMULATIVE,
          }),
          report,
        ),
        exportIntervalMillis:
          environment === "development"
            ? METRIC_INTERVAL_DEVELOPMENT_MS
            : METRIC_INTERVAL_MS,
        exportTimeoutMillis: EXPORT_TIMEOUT_MS,
      }),
    ],
  });

  context.setGlobalContextManager(
    new AsyncLocalStorageContextManager().enable(),
  );
  trace.setGlobalTracerProvider(tracerProvider);
  metrics.setGlobalMeterProvider(meterProvider);

  register({ include: IMPORTED_PACKAGES });
  registerInstrumentations({
    tracerProvider,
    meterProvider,
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: ({ url }) => isProbePath(url),
        // Only what a request or a job waits for, not a library's calls of its own.
        requireParentforOutgoingSpans: true,
      }),
      // A step for each middleware would bury the handler; the routes are read either way.
      new ExpressInstrumentation({
        ignoreLayersType: [
          ExpressLayerType.MIDDLEWARE,
          ExpressLayerType.ROUTER,
        ],
      }),
      new PgInstrumentation({ requireParentSpan: true }),
      new RedisInstrumentation({ requireParentSpan: true }),
      new AmqplibInstrumentation(),
      // The app's own handler logs a crash and reports it.
      new RuntimeNodeInstrumentation({ captureUncaughtException: false }),
    ],
  });

  setTelemetryRunning(() =>
    Promise.allSettled([
      tracerProvider.forceFlush(),
      meterProvider.forceFlush(),
    ]),
  );
  logger.info("[TELEMETRY] Sending traces and metrics.", {
    sampleRate: options.sampleRate,
  });
};
