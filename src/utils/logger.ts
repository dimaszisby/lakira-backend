import { isSpanContextValid, trace, TraceFlags } from "@opentelemetry/api";
import { createLogger, format, transports, Logger } from "winston";
import { SENSITIVE_KEY_PATTERN } from "../config/sensitive-keys.js";
import { requestIdStorage } from "@/shared/middleware/request-id.js";
import { APP_NAME } from "@/config/app-name.js";
import {
  DRIVER_ERROR_NAME,
  maskQuotedValues,
} from "@/utils/mask-quoted-values.js";

const { combine, timestamp, printf, errors, colorize, json, splat } = format;
// Reads process.env directly rather than the Zod-validated env, as app-name.ts does:
// importing envManager here would make every import of the logger parse and validate
// the whole environment. Normalised here because it now selects the console format, and
// zodEnv lowercases NODE_ENV while this does not.
const nodeEnv = (process.env.NODE_ENV || "development").toLowerCase();

// Release identity (ADR-0039 Part 1) — same bypass of envManager as nodeEnv above.
// Mirrors zodEnv.ts's precedence (APP_RELEASE wins; falls back to Render's own
// RENDER_GIT_COMMIT; "unknown" otherwise) so this one-line duplicate can't drift silently.
const release =
  process.env.APP_RELEASE || process.env.RENDER_GIT_COMMIT || "unknown";

// Every record carries these. The logger's `defaultMeta`, and what
// `reduceLoggedErrors` puts back where it rebuilds a record around an error,
// so a field added here reaches both (logger-polish D-01).
const DEFAULT_META = { service: APP_NAME, release } as const;

const LOG_LEVELS = [
  "error",
  "warn",
  "info",
  "http",
  "verbose",
  "debug",
  "silly",
] as const;

// LOG_LEVEL is declared in zodEnv.ts, which is the fail-fast contract for every other
// consumer. This module does not import it (see nodeEnv, above), so it re-validates the
// raw value and falls back to the same default the schema uses.
const resolveLevel = (): string => {
  const raw = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (raw && (LOG_LEVELS as readonly string[]).includes(raw)) return raw;
  // "http" (winston npm level 3), not "info" (2), so HTTP access lines are included by
  // default — at "info" they are silently dropped, which would ship access logging that
  // does not exist in production. Includes error/warn/info/http, excludes verbose/debug.
  return nodeEnv === "production" ? "http" : "debug";
};

// What an error is allowed to say about itself in a log record, besides its
// message and stack. Winston copies every own property of an error passed to a
// log call onto the record, and a database error's own properties are its SQL
// and bound values. Scalars only, and only these (log-redaction-coverage D-06).
const ERROR_FIELD_ALLOWLIST: ReadonlySet<string> = new Set([
  "name",
  "code",
  "errno",
  "syscall",
  "status",
  "statusCode",
  "expose",
  "type",
  "kind",
  "isOperational",
]);

// Postgres's own description of a failure: the SQLSTATE and schema names, never
// row data. `detail` is left out on purpose; it quotes the offending values.
const DB_ERROR_FIELDS = ["code", "constraint", "table", "column"] as const;

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

/**
 * The driver's error behind a database error, or undefined for any other: Sequelize
 * keeps it as `original`, and one that Sequelize did not wrap is its own (#389).
 */
const driverErrorOf = (error: Error): Record<string, unknown> | undefined => {
  const { original, code } = error as { original?: unknown; code?: unknown };
  if (original !== null && typeof original === "object") {
    return original as Record<string, unknown>;
  }
  return error.name === DRIVER_ERROR_NAME && typeof code === "string"
    ? (error as unknown as Record<string, unknown>)
    : undefined;
};

const describeDbError = (error: Error): Record<string, string> | undefined => {
  const source = driverErrorOf(error);
  if (!source) return undefined;
  const db: Record<string, string> = {};
  for (const field of DB_ERROR_FIELDS) {
    const value = source[field];
    if (typeof value === "string") db[field] = value;
  }
  return Object.keys(db).length > 0 ? db : undefined;
};

// A database error's message can quote a submitted value. Wherever the raw
// message appears, in the record's message or stack or a nested error's
// message, it is replaced by its masked form (log-redaction-coverage D-16).
// Only a database error, as above.
function maskDbText<T>(text: T, error: Error): T {
  if (typeof text !== "string") return text;
  const source = driverErrorOf(error);
  if (!source) return text;
  const raws = [error.message, source.message];
  let masked: string = text;
  for (const raw of raws) {
    if (typeof raw === "string" && raw.length > 0) {
      masked = masked.split(raw).join(maskQuotedValues(raw));
    }
  }
  return masked as T;
}

/**
 * An error's message as it may be written into a log line's text: a database error's quoted
 * values masked, as when the error itself is logged. Anything else thrown is written as
 * `String(value)`. For the message text only: metadata takes the error itself, which the
 * logger reduces (log-and-ci-leaks D-01; audit 2026-10-20 X3).
 */
export function loggableErrorMessage(error: unknown): string {
  return error instanceof Error
    ? maskDbText(error.message, error)
    : String(error);
}

/** An error's stack, masked as its message is; it repeats the message on its first line. */
export function loggableErrorStack(error: unknown): string | undefined {
  return error instanceof Error && typeof error.stack === "string"
    ? maskDbText(error.stack, error)
    : undefined;
}

/** The allowlisted view of an error: its scalar identity fields, and `db`. */
function summarizeError(error: Error): Record<string, unknown> {
  const source = error as unknown as Record<string, unknown>;
  const summary: Record<string, unknown> = { name: error.name };
  for (const key of Object.keys(source)) {
    if (ERROR_FIELD_ALLOWLIST.has(key) && isScalar(source[key])) {
      summary[key] = source[key];
    }
  }
  const db = describeDbError(error);
  if (db) summary.db = db;
  return summary;
}

// What replaces an object or an array the walk does not descend into.
const TRUNCATED = "[Truncated]";
const MAX_DEPTH = 5;

/**
 * A copy of a value that is safe to write: errors reduced to their allowlisted
 * view, sensitive keys masked. It fails closed at the depth limit: what it has
 * not walked it drops, since it cannot vouch for it (log-redaction-coverage
 * D-07). The limit also bounds a cycle.
 */
export function redactObject(obj: unknown, depth: number): unknown {
  if (obj instanceof Error) {
    return { ...summarizeError(obj), message: maskDbText(obj.message, obj) };
  }
  if (obj === null || typeof obj !== "object" || obj instanceof Date) {
    return obj;
  }
  if (depth >= MAX_DEPTH) {
    return TRUNCATED;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => redactObject(item, depth + 1));
  }
  const record = obj as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    result[key] = SENSITIVE_KEY_PATTERN.test(key)
      ? "***REDACTED***"
      : redactObject(record[key], depth + 1);
  }
  return result;
}

// The same, for the record itself: its own keys are depth 0.
const redactRecord = (record: Record<string, unknown>): void => {
  for (const key of Object.keys(record)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      record[key] = "***REDACTED***";
    } else if (record[key] !== null && typeof record[key] === "object") {
      record[key] = redactObject(record[key], 1);
    }
  }
};

const SPLAT = Symbol.for("splat");
const LEVEL = Symbol.for("level");

type LogRecord = Record<string | symbol, unknown>;

// What the record owns. An error's key of the same name never replaces these.
const RECORD_FIELDS: ReadonlySet<string> = new Set([
  "level",
  "message",
  "stack",
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  !(value instanceof Error);

// First in the chain, so that no later step holds anything a log call was
// given in the form it was given. Winston copies an error's own properties onto
// the record in `logger.log`, copies them again in `splat()`, and `splat()`
// prints an argument whole when the message has a `%j`, `%s` or `%o` token,
// which a message built from client text can have. A token also keeps metadata
// off the record until `splat()` has run, where key redaction cannot see it.
// So this step undoes the first copy, and replaces every argument of the call
// and every value already on the record with a sanitised copy: an error
// reduced to its allowlisted view wherever it sits, sensitive keys masked,
// nothing below the depth limit (log-redaction-coverage D-06, D-07).
const reduceLoggedErrors = format((info) => {
  const record = info as unknown as LogRecord;

  // `logger.error(err)`: Winston uses the error itself as the record.
  if (info instanceof Error) {
    return {
      ...summarizeError(info),
      level: record.level,
      [LEVEL]: record[LEVEL],
      message: maskDbText(info.message, info),
      stack: maskDbText(info.stack, info),
      ...DEFAULT_META,
    } as unknown as typeof info;
  }

  // `logger.log({ level, message: err })`.
  if (record.message instanceof Error) {
    const error = record.message;
    record.message = maskDbText(error.message, error);
    record.stack = maskDbText(error.stack, error);
    Object.assign(record, summarizeError(error));
  }

  const args = record[SPLAT];
  if (Array.isArray(args)) {
    const hasError = args.some((arg) => arg instanceof Error);
    for (const arg of args) {
      if (!(arg instanceof Error)) continue;
      for (const key of Object.keys(arg)) {
        if (!RECORD_FIELDS.has(key)) delete record[key];
      }
      // Winston has appended the error's message to the record's, and copied
      // its stack.
      record.message = maskDbText(record.message, arg);
      record.stack = maskDbText(record.stack, arg);
    }
    const reduced = args.map((arg) =>
      arg instanceof Error ? summarizeError(arg) : redactObject(arg, 0),
    );
    if (hasError) {
      // The copy may have replaced the logger's own defaults, or metadata
      // passed beside the error; put both back, then each error's view.
      Object.assign(record, DEFAULT_META);
      for (const arg of reduced) {
        if (isPlainObject(arg)) Object.assign(record, arg);
      }
    }
    record[SPLAT] = reduced;
  }

  redactRecord(record as Record<string, unknown>);
  return info;
});

// Last, over the finished record: what `splat()` and the steps between added.
const redactSensitive = format((info) => {
  redactRecord(info as unknown as Record<string, unknown>);
  return info;
});

const attachRequestId = format((info) => {
  const requestId = requestIdStorage.getStore();
  if (requestId) {
    (info as unknown as Record<string, unknown>).requestId = requestId;
  }
  return info;
});

// The ids of the trace being recorded, under the names a log backend links by (ADR-0149). Only
// of one that is kept: with a sampling rate below 1, the id of any other leads nowhere. With
// telemetry off there is never one, and the API package alone does nothing.
const attachTraceIds = format((info) => {
  const span = trace.getActiveSpan()?.spanContext();
  if (
    span &&
    isSpanContextValid(span) &&
    (span.traceFlags & TraceFlags.SAMPLED) !== 0
  ) {
    Object.assign(info, { trace_id: span.traceId, span_id: span.spanId });
  }
  return info;
});

// Winston's `colorize()` rewrites `info.level` to "\x1b[32minfo\x1b[39m". Uppercasing that
// whole string also uppercases the escape terminator ("\x1b[39m" -> "\x1b[39M"), which is not
// a valid SGR sequence — which is why the dev console colours never actually rendered.
// The uncolourised level is still available under winston's LEVEL symbol, so uppercase only
// that word within the colourised string and leave the escape codes untouched.
const logFormat = printf((info) => {
  const { message, timestamp, stack, requestId, trace_id: traceId } = info;
  const plainLevel = String(
    (info as unknown as Record<symbol, unknown>)[LEVEL] ?? info.level,
  );
  const level = String(info.level).replace(
    plainLevel,
    plainLevel.toUpperCase(),
  );
  const rid =
    (requestId ? ` [${requestId}]` : "") +
    (traceId ? ` [trace ${traceId}]` : "");
  return `${timestamp}${rid} [${level}]: ${String(stack || message)}`;
});

const logger: Logger = createLogger({
  level: resolveLevel(),
  format: combine(
    reduceLoggedErrors(),
    timestamp(),
    errors({ stack: true }),
    splat(),
    attachRequestId(),
    attachTraceIds(),
    redactSensitive(),
    json(),
  ),
  defaultMeta: DEFAULT_META,
  // ADR-0041 — the application writes its log stream to stdout and nothing else. It does
  // not create, rotate, route, or retain log files in any environment. Collection is the
  // platform's responsibility: Render captures stdout in production, the json-file driver
  // in docker-compose.yml does locally.
  //
  // Note there is NO transport-level format outside development: the logger chain already
  // ends in json(), whose output lives in info[Symbol.for("message")]. Re-applying json()
  // here would serialise a second time and lose it.
  transports: [
    new transports.Console({
      // Everything on stdout, so ordering across levels is preserved for the collector.
      // Set explicitly so a future change to winston's default cannot split the stream.
      stderrLevels: [],
      consoleWarnLevels: [],
      ...(nodeEnv === "development"
        ? { format: combine(colorize(), logFormat) }
        : {}),
    }),
  ],
  // Near-inert with a single sink, but it still stops an EPIPE on a closed stdout from
  // taking the process down.
  exitOnError: false,
});

/**
 * The line for an unhandled rejection, in server.ts and worker.ts. An Error goes
 * as the error argument, as an uncaught exception does; anything else goes into
 * the message. Passed as a further argument after a string, the reason was
 * dropped by `splat()` (v6-small-items D-02).
 */
export const logUnhandledRejection = (
  prefix: string,
  reason: unknown,
): void => {
  if (reason instanceof Error) {
    logger.error(`${prefix} Unhandled rejection:`, reason);
  } else {
    logger.error(
      `${prefix} Unhandled rejection: ${loggableErrorMessage(reason)}`,
    );
  }
};

/**
 * Resolves once stdout has taken every line logged so far. A write to a pipe can still
 * be pending when `process.exit()` runs, which drops it, so without this the line
 * describing a crash can be lost — precisely the incident case ADR-0041 exists to
 * serve. Bounded, so a wedged stdout cannot hang shutdown indefinitely.
 *
 * The logger stays open: an exit also waits on Sentry, and a line logged meanwhile, by a
 * second signal or a Redis still reconnecting, ended the process with code 7 when this
 * closed it, before the report was sent (#463 G60).
 */
export const flushLogs = (timeoutMs = 2000): Promise<void> =>
  new Promise((resolve) => {
    const bail = setTimeout(resolve, timeoutMs);
    // The next turn, by when Winston has handed stdout what it held. stdout calls back in
    // order, so an empty write is answered after every line before it.
    setImmediate(() => {
      process.stdout.write("", () => {
        clearTimeout(bail);
        resolve();
      });
    });
  });

export default logger;
