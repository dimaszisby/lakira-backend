import {
  SpanKind,
  type AttributeValue,
  type Attributes,
} from "@opentelemetry/api";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";
import logger from "@/utils/logger.js";
import { scrubText } from "@/utils/sentry-scrub.js";
import type { ReportExport } from "./export-health.js";

/**
 * The attributes of a trace's steps that leave, by exact name (ADR-0150). Anything else is
 * dropped, so an upgrade that adds one can only send less. No URL or path is here: the route
 * says which endpoint it was, and an unknown path can hold anything. A value that is kept is
 * still cleaned. `docs/reference/telemetry.md` lists them, and a test keeps the two the same.
 */
export const SPAN_ATTRIBUTES = [
  "http.request.method",
  "http.route",
  "http.response.status_code",
  "error.type",
  "server.address",
  "server.port",
  "db.system.name",
  "db.namespace",
  "db.operation.name",
  "messaging.system",
  "messaging.destination",
  "messaging.operation",
  "messaging.rabbitmq.routing_key",
  "messaging.message_id",
];
const ALLOWED: ReadonlySet<string> = new Set(SPAN_ATTRIBUTES);

// On an incoming request these are the `Host` header, which the caller writes.
const FROM_THE_HOST_HEADER: ReadonlySet<string> = new Set([
  "server.address",
  "server.port",
]);

const cleanValue = (value: AttributeValue): AttributeValue => {
  if (typeof value === "string") return scrubText(value);
  if (!Array.isArray(value)) return value;
  return value.map((item) =>
    typeof item === "string" ? scrubText(item) : item,
  ) as AttributeValue;
};

const cleanAttributes = (span: ReadableSpan): Attributes => {
  const out: Attributes = {};
  for (const [name, value] of Object.entries(span.attributes)) {
    if (value === undefined || !ALLOWED.has(name)) continue;
    if (span.kind === SpanKind.SERVER && FROM_THE_HOST_HEADER.has(name)) {
      continue;
    }
    out[name] = cleanValue(value);
  }
  return out;
};

const text = (value: AttributeValue | undefined): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** `SELECT`, from `pg.query:SELECT lakira_test`: `pg` puts it in the name alone. */
const databaseOperation = (span: ReadableSpan): string | undefined =>
  text(span.attributes["db.operation.name"]) ??
  /^pg\.query:([A-Za-z]+)(?: |$)/.exec(span.name)?.[1];

/**
 * A step's name, built from what is allowed to leave wherever that is possible. A database
 * library writes its statement or its key into names of its own.
 */
const cleanName = (span: ReadableSpan, attributes: Attributes): string => {
  const system = text(attributes["db.system.name"]);
  if (system) {
    const operation = text(attributes["db.operation.name"]);
    if (operation) return `${system} ${operation}`;
    return /^[\w.-]{1,40}$/.test(span.name) ? span.name : system;
  }
  const method = text(attributes["http.request.method"]);
  if (method) {
    // A method the libraries don't know is `_OTHER`; the name they give has it as it was sent.
    const verb = method === "_OTHER" ? "HTTP" : method;
    const route = text(attributes["http.route"]);
    return route ? `${verb} ${route}` : verb;
  }
  return scrubText(span.name);
};

/**
 * What leaves of one step. Every field is written out, so one that an upgrade adds to the type
 * stops the build rather than going out unread. An error keeps its type: its message and stack
 * are Sentry's, cleaned there.
 */
export const scrubSpan = (span: ReadableSpan): ReadableSpan => {
  const attributes = cleanAttributes(span);
  const operation = attributes["db.system.name"]
    ? databaseOperation(span)
    : undefined;
  if (operation) attributes["db.operation.name"] = scrubText(operation);

  return {
    name: cleanName(span, attributes),
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    duration: span.duration,
    ended: span.ended,
    status: { code: span.status.code },
    attributes,
    links: span.links.map(({ context }) => ({ context })),
    events: span.events
      .filter(({ name }) => name === "exception")
      .map(({ name, time, attributes: recorded }) => {
        const type = text(recorded?.["exception.type"]);
        return {
          name,
          time,
          attributes: type ? { "exception.type": scrubText(type) } : {},
        };
      }),
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
};

/**
 * The gate every trace passes on its way out (ADR-0150). A step the filter fails on is dropped,
 * never sent as it was.
 */
export const createScrubbingExporter = (
  exporter: SpanExporter,
  report: ReportExport,
  scrub: (span: ReadableSpan) => ReadableSpan = scrubSpan,
): SpanExporter => {
  let failureLogged = false;
  const cleaned = (span: ReadableSpan): ReadableSpan[] => {
    try {
      return [scrub(span)];
    } catch (error) {
      if (!failureLogged) {
        failureLogged = true;
        logger.warn(
          "[TELEMETRY] The filter failed on a trace step, which was dropped. Later ones are dropped without a line.",
          { errorName: error instanceof Error ? error.name : typeof error },
        );
      }
      return [];
    }
  };
  return {
    export: (spans, done) => {
      exporter.export(spans.flatMap(cleaned), (result) => {
        report("traces", result);
        done(result);
      });
    },
    forceFlush: async () => exporter.forceFlush?.(),
    shutdown: () => exporter.shutdown(),
  };
};
