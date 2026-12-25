import { isIP } from "node:net";
import type { ExhaustiveDataCollection } from "@sentry/node";
import { SENSITIVE_KEY_PATTERN } from "../config/sensitive-keys.js";
import logger, { redactObject } from "./logger.js";
import { DRIVER_ERROR_NAME, maskQuotedValues } from "./mask-quoted-values.js";
import { EMAIL_IN_TEXT, maskEmails } from "./mask-emails.js";

/**
 * The parts of a Sentry event this scrubber touches. Structural rather than importing
 * Sentry's `ErrorEvent`, so a version bump cannot silently change what is scrubbed.
 */
export type ScrubbableEvent = {
  message?: string;
  server_name?: string;
  transaction?: string;
  tags?: Record<string, unknown>;
  logentry?: { message?: string; params?: unknown[] };
  request?: {
    url?: string;
    headers?: Record<string, string>;
    cookies?: Record<string, string> | string;
    data?: unknown;
    query_string?: unknown;
  };
  user?: Record<string, unknown>;
  breadcrumbs?: ScrubbableBreadcrumb[];
  exception?: { values?: { type?: string; value?: string }[] };
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
};

export type ScrubbableBreadcrumb = {
  message?: string;
  data?: Record<string, unknown>;
};

/**
 * The parts of a span that can carry request or query text, in the `StreamedSpanJSON`
 * shape `beforeSendSpan` receives from Sentry 11: the op is the `sentry.op` attribute,
 * and what 10 called the description and the data are the name and the attributes
 * (sentry-11-data-collection D-03).
 */
export type ScrubbableSpan = {
  name?: string;
  attributes?: Record<string, unknown>;
};

/**
 * A Sentry log, for `beforeSendLog`. The SDK passes a parameterized message as a
 * `String` object that also carries the template and its values.
 */
/** A Sentry metric, for `beforeSendMetric` (#317 Y2). */
export type ScrubbableMetric = {
  name: string;
  value: number;
  type: unknown;
  unit?: unknown;
  attributes?: Record<string, unknown>;
};

export type ScrubbableLog = {
  message: unknown;
  attributes?: Record<string, unknown>;
};

const REDACTED = "***REDACTED***";

/** Everything from the query string or the fragment on. A list search rides there. */
export const stripQuery = (url: string): string => url.replace(/[?#].*$/s, "");

// The `user:password@` of a URL of any scheme: a connection URL in an error
// message carries its password there (D-14).
const USERINFO_IN_TEXT = /\b([a-z][\w+.-]{0,30}:\/\/)[^\s/?#@]{1,512}@/gi;

const stripUserinfo = (text: string): string =>
  text.replace(USERINFO_IN_TEXT, "$1[credentials]@");

// Every quantifier is bounded: an error message can echo request text, and an
// unbounded run retried from each position costs quadratic time.
const MAX_TEXT = 16_384;
const URL_IN_TEXT = /(https?:\/\/[^\s?#'")<>]{1,2000})[?#][^\s'")<>]{0,4000}/gi;
const QUERY_IN_TEXT =
  /([^\s?#"'()<>]{1,2000})\?[\w.%[\]-]{1,64}=[^\s"')<>]{0,4000}/g;
const JWT_IN_TEXT =
  /eyJ[\w-]{5,2000}\.[\w-]{5,4000}\.[\w-]{0,2000}(?:\.[\w-]{0,4000}){0,2}/g;
const SCHEME_TOKEN_IN_TEXT = /\b(Bearer|Basic)\s+[\w.~+/=-]{8,4000}/gi;

const ZONE_ID = /%[\w.-]+$/;

const isOneAddress = (text: string): boolean => {
  const bare = text.trim().replace(ZONE_ID, "");
  // "::" parses as an address and is also ordinary punctuation.
  if (!/[0-9a-f]/i.test(bare)) return false;
  if (isIP(bare)) return true;
  // "[2001:db8::1]", "[2001:db8::1]:443" and "203.0.113.9:443".
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(bare);
  if (bracketed) return isIP(bracketed[1].replace(ZONE_ID, "")) !== 0;
  return isIP(bare.replace(/:\d{1,5}$/, "")) === 4;
};

/**
 * A network address, or a comma-separated list of them. The SDK names the peer
 * address differently from one release to the next, so an attribute is judged by
 * what it holds as well as by what it is called (D-13).
 */
const isAddress = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 512 &&
  value.trim() !== "" &&
  value.split(",").every(isOneAddress);

// A run with no separator in it: what an address would be written as inside a
// message, a URL ("//203.0.113.9:5000/") or a header ("for=203.0.113.9").
const ADDRESS_CANDIDATE = /[^\s,;()<>"'=/@]{2,80}/g;

const maskAddressRun = (run: string): string => {
  const tail = /[.!?]+$/.exec(run)?.[0] ?? "";
  const core = tail ? run.slice(0, -tail.length) : run;
  return isOneAddress(core) ? `[address]${tail}` : run;
};

/** Text with each address in it replaced; a host name is left alone. */
const maskAddresses = (text: string): string =>
  text.replace(ADDRESS_CANDIDATE, maskAddressRun);

/** A URL value: no query string, no userinfo, no address. The path is kept (D-14). */
// The path too can hold an address: an unmatched route keeps what was sent (audit 2026-10-20
// X5). After the query and userinfo are gone, so userinfo cannot be half-matched as one.
const cleanUrl = (url: string): string =>
  maskEmails(maskAddresses(stripUserinfo(stripQuery(url))));

/**
 * Cleans free text that leaves for Sentry: an exception's message, a breadcrumb, a
 * header value. In this order, so a query string takes its address with it, and
 * userinfo goes before the email pattern can take half of it. It catches userinfo,
 * a query string, a token and an address. It does not catch a name or any other
 * detail a message holds, nor a key with no recognisable shape
 * (kit log-redaction-coverage, D-12 and D-14).
 */
export const scrubText = (text: string): string =>
  stripUserinfo(
    text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}[Truncated]` : text,
  )
    .replace(URL_IN_TEXT, "$1")
    .replace(QUERY_IN_TEXT, "$1")
    .replace(JWT_IN_TEXT, "[token]")
    .replace(SCHEME_TOKEN_IN_TEXT, "$1 [token]")
    .replace(EMAIL_IN_TEXT, "[email]")
    .replace(ADDRESS_CANDIDATE, maskAddressRun);

/**
 * Every string of the body, a context or `extra`, at any depth, cleaned as free
 * text: a value under a harmless key can still hold an email, a token or a query
 * string, which the key pattern never sees (#317 Y2).
 */
const scrubTextDeep = (value: unknown, depth = 0): unknown => {
  if (typeof value === "string") return scrubText(value);
  if (value === null || typeof value !== "object" || depth >= MAX_DEPTH) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubTextDeep(item, depth + 1));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      scrubTextDeep(item, depth + 1),
    ]),
  );
};

// A host name that holds an address in another spelling: dashes or underscores
// for the dots of IPv4 ("ip-10-0-0-5.internal"), dashes for the colons of a full
// IPv6 (#317 X13).
const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const SPELLED_IPV4 = new RegExp(
  `(?<![\\d])${OCTET}(?:[-_.]${OCTET}){3}(?![\\d])`,
  "g",
);
const SPELLED_IPV6 =
  /(?<![0-9a-f])[0-9a-f]{1,4}(?:-[0-9a-f]{1,4}){7}(?![0-9a-f])/gi;

/** `server_name`: an address in it, written any way, becomes `[address]`. */
const maskServerName = (name: string): string =>
  maskAddresses(name)
    .replace(SPELLED_IPV6, "[address]")
    .replace(SPELLED_IPV4, "[address]");

const redactRecord = (
  record: Record<string, string>,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const key of Object.keys(record)) {
    const value = record[key];
    // A referer or an origin is a URL the browser was on, query string included.
    out[key] = SENSITIVE_KEY_PATTERN.test(key)
      ? REDACTED
      : typeof value === "string"
        ? scrubText(value)
        : value;
  }
  return out;
};

// Attribute and breadcrumb keys, in Sentry's and OpenTelemetry's spellings.
const URL_KEY = /(^|[._])(url|uri|target)([._]|$)/i;
const DROPPED_KEY =
  /^(url\.(query|fragment)|http\.query|db\.(statement|query\.(text|parameter.*))|(.+\.)?(ip|ip_address|client_ip)|.+\.addr|client\.address|network\.(peer|local)\.address)$/i;
const MAX_DEPTH = 5;

/**
 * The span attributes that leave, by name (#256, ADR-0091). Anything else is
 * dropped, so an SDK upgrade that adds an attribute can only send less. Sentry's
 * own `sentry.*` keys are what its UI reads. The host names and ports are kept on
 * purpose: they are how a trace is read (log-redaction-coverage D-13). A kept
 * value is still cleaned as before.
 */
const SPAN_ATTRIBUTE_ALLOWED =
  /^(sentry\.[\w.]+|http\.(request\.method|response\.status_code|route|response_content_length|url|target)|url\.(path|full|scheme)|express\.(name|type)|db\.(system(\.name)?|operation(\.name)?|namespace|name)|server\.(address|port)|net\.(host|peer)\.(name|port)|user\.id)$/;

/**
 * One value of span attributes or breadcrumb data, at any depth: a console
 * breadcrumb keeps its raw arguments in an array. A URL keeps its path, where the
 * key-based mask would have blanked it: `url` is on the sensitive list because a
 * connection URL holds a password, and here it is the request that was made.
 */
const scrubValue = (key: string, value: unknown, depth: number): unknown => {
  if (typeof value === "string") {
    // Reached for an item of an array: an attribute's own value is dropped with
    // its key in scrubData.
    if (isAddress(value)) return REDACTED;
    if (URL_KEY.test(key)) return cleanUrl(value);
    return SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : scrubText(value);
  }
  if (SENSITIVE_KEY_PATTERN.test(key)) return REDACTED;
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Error) return scrubText(value.message);
  if (depth >= MAX_DEPTH) return "[Truncated]";
  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(key, item, depth + 1));
  }
  return scrubData(value as Record<string, unknown>, depth + 1);
};

const scrubData = (
  data: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (DROPPED_KEY.test(key) || isAddress(value)) continue;
    out[key] = scrubValue(key, value, depth);
  }
  return out;
};

const SEGMENT_NAME = "sentry.segment.name";
// A segment name that may leave as it is: a route ("GET /api/v1/x") or a plain
// job name. Anything else, a statement above all, is cut to its first word, so a
// statement's values never leave however it begins (#317 Y1, PR 4 review M1).
const SAFE_SEGMENT_NAME =
  /^(?:(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/\S*|[\w.:/-]+(?: [\w.:/-]+){0,3})$/;
const SQL_WORDS =
  /^(?:select|insert|update|delete|with|values|table|explain|truncate|merge|call|copy|create|alter|drop|lock|do|notify|prepare|execute|declare|fetch|set|show)$/i;

const safeSegmentName = (name: string): string => {
  const trimmed = name.trim();
  const words = trimmed.split(/\s+/);
  if (
    trimmed.length <= 120 &&
    SAFE_SEGMENT_NAME.test(trimmed) &&
    !(words.length > 1 && SQL_WORDS.test(words[0]))
  ) {
    return trimmed;
  }
  return (
    /[A-Za-z]+/
      .exec(trimmed.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, ""))?.[0]
      ?.toUpperCase() ?? "[segment]"
  );
};

/**
 * Span or trace attributes: the allowlisted ones, cleaned. A segment name that is
 * a statement is reduced to its keyword: a span whose segment is a database span
 * carries the statement there, values inlined, and `sentry.*` passes the
 * allowlist (#317 Y1).
 */
const scrubSpanAttributes = (
  attributes: Record<string, unknown>,
): Record<string, unknown> => {
  const scrubbed = scrubData(
    Object.fromEntries(
      Object.entries(attributes).filter(([key]) =>
        SPAN_ATTRIBUTE_ALLOWED.test(key),
      ),
    ),
  );
  const segment = attributes[SEGMENT_NAME];
  if (typeof segment === "string") {
    scrubbed[SEGMENT_NAME] = safeSegmentName(segment);
  }
  return scrubbed;
};

type ScrubbableException = { type?: string; value?: string };

const isDatabaseException = ({ type }: ScrubbableException): boolean =>
  type === DRIVER_ERROR_NAME || type?.startsWith("Sequelize") === true;

/**
 * An event's exceptions: the error and the ones linked to it. A database error's
 * message can quote a submitted value (D-16), so what it quotes is masked, whether
 * Sequelize or the driver raised it, and again wherever another exception of the event
 * repeats that message. What any other error quotes is left (#389).
 */
const scrubExceptions = (exceptions: ScrubbableException[]): void => {
  // Longest first: a message that holds another is masked whole.
  const databaseTexts = exceptions
    .filter(isDatabaseException)
    .flatMap(({ value }) => (value ? [value] : []))
    .sort((a, b) => b.length - a.length);
  for (const exception of exceptions) {
    if (typeof exception.value !== "string") continue;
    const masked = isDatabaseException(exception)
      ? maskQuotedValues(exception.value)
      : databaseTexts.reduce(
          (text, raw) => text.split(raw).join(maskQuotedValues(raw)),
          exception.value,
        );
    exception.value = scrubText(masked);
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Strips credentials and request text from a Sentry event before egress.
 *
 * `SENTRY_DATA_COLLECTION` turns off every category the SDK collects on its own, but
 * an error's message still goes out as the exception value, and the application
 * passes tags, extra and context explicitly. All of that is cleaned here, and so is
 * the request, in case a category is ever turned back on.
 *
 * See `docs/internal/initiatives/log-redaction-coverage/decisions.md` D-02 and D-12.
 */
export const scrubSentryEvent = <T extends ScrubbableEvent>(event: T): T => {
  if (typeof event.message === "string") {
    event.message = scrubText(event.message);
  }
  // The matched route as a rule, but an unmatched raw path reaches it as well.
  if (typeof event.transaction === "string") {
    event.transaction = scrubText(event.transaction);
  }
  // The SDK sets it to the host name, which can be an address (#256).
  if (typeof event.server_name === "string") {
    event.server_name = maskServerName(event.server_name);
  }
  if (isRecord(event.tags)) event.tags = scrubData(event.tags);
  if (event.logentry) {
    const { logentry } = event;
    if (typeof logentry.message === "string") {
      logentry.message = scrubText(logentry.message);
    }
    if (Array.isArray(logentry.params)) {
      logentry.params = scrubValue("params", logentry.params, 0) as unknown[];
    }
  }
  if (event.request) {
    if (typeof event.request.url === "string") {
      event.request.url = cleanUrl(event.request.url);
    }
    delete event.request.query_string;
    if (event.request.headers) {
      event.request.headers = redactRecord(event.request.headers);
    }
    // Cookies are never useful in a stack trace and always carry the session.
    delete event.request.cookies;
    if (event.request.data !== undefined) {
      event.request.data = scrubTextDeep(redactObject(event.request.data, 0));
    }
  }
  if (event.user) {
    // An id names a person without describing them.
    const { id } = event.user;
    if (id === undefined || id === null) delete event.user;
    else event.user = { id };
  }
  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (typeof crumb.message === "string") {
        crumb.message = scrubText(crumb.message);
      }
      if (isRecord(crumb.data)) crumb.data = scrubData(crumb.data);
    }
  }
  scrubExceptions(event.exception?.values ?? []);
  if (event.extra) {
    event.extra = scrubTextDeep(redactObject(event.extra, 0)) as Record<
      string,
      unknown
    >;
  }
  if (event.contexts) {
    // The trace context carries the root span's attributes, on errors too. They
    // are cleaned from the original: the key-based mask would blank a `url` key.
    const trace = event.contexts.trace;
    const traceData =
      isRecord(trace) && isRecord(trace.data)
        ? scrubSpanAttributes(trace.data)
        : null;
    // A socket error's context carries the address it failed to reach.
    event.contexts = scrubTextDeep(redactObject(event.contexts, 0)) as Record<
      string,
      unknown
    >;
    const redactedTrace = event.contexts.trace;
    if (traceData && isRecord(redactedTrace)) redactedTrace.data = traceData;
  }
  return event;
};

const isDatabaseSpan = (span: ScrubbableSpan): boolean => {
  const op = span.attributes?.["sentry.op"];
  return (
    op === "db" ||
    (typeof op === "string" && op.startsWith("db.")) ||
    Object.keys(span.attributes ?? {}).some((key) =>
      key.startsWith("db.system"),
    )
  );
};

/** The operation a database span ran, without the statement that carried its values. */
const databaseOperation = (span: ScrubbableSpan): string => {
  const named =
    span.attributes?.["db.operation.name"] ?? span.attributes?.["db.operation"];
  if (typeof named === "string" && named) return named;
  const verb = /^\s*([A-Za-z]+)/.exec(span.name ?? "")?.[1];
  return verb ? verb.toUpperCase() : "DB";
};

/**
 * One span, for `beforeSendSpan`. Spans are streamed (Sentry 11's default, pinned in
 * `Sentry.init`), so there is no transaction event to clean. A database span's name
 * can be the SQL statement, which Sequelize writes with its values inlined; there is
 * no reliable way to clean it, so it is replaced by the operation.
 */
export const scrubSentrySpan = <T extends ScrubbableSpan>(span: T): T => {
  if (isDatabaseSpan(span)) {
    const statement = span.name;
    span.name = databaseOperation(span);
    // Its own segment: the segment name is the statement too (#317 Y1).
    if (
      typeof statement === "string" &&
      span.attributes &&
      span.attributes[SEGMENT_NAME] === statement
    ) {
      span.attributes[SEGMENT_NAME] = span.name;
    }
  } else if (typeof span.name === "string") {
    span.name = scrubText(span.name);
  }
  if (isRecord(span.attributes)) {
    span.attributes = scrubSpanAttributes(span.attributes);
  }
  return span;
};

/**
 * `beforeSendLog`. Sentry 11 sends a log only when `Sentry.logger` or a logging
 * integration is used, and the app uses neither; the hook is wired so that starting
 * to cannot skip the scrubber (D-14). A parameterized message becomes a plain
 * string: its template values are the raw arguments.
 */
export const scrubSentryLog = <T extends ScrubbableLog>(log: T): T => {
  log.message = scrubText(String(log.message));
  if (isRecord(log.attributes)) log.attributes = scrubData(log.attributes);
  return log;
};

/**
 * `beforeSendMetric`. The app sends no metrics; the hook is wired so that
 * starting to cannot skip the scrubber, as for logs (#317 Y2). The name and the
 * attributes are cleaned; the value, type and unit are numbers and labels.
 */
export const scrubSentryMetric = <T extends ScrubbableMetric>(metric: T): T => {
  metric.name = scrubText(String(metric.name));
  if (isRecord(metric.attributes)) {
    // The SDK adds the user's name and email; only the id may leave, as on a span.
    const rest = { ...metric.attributes };
    delete rest["user.name"];
    delete rest["user.email"];
    metric.attributes = scrubData(rest);
  }
  return metric;
};

type ScrubHooks = {
  beforeSend: <T extends ScrubbableEvent>(event: T) => T;
  beforeSendSpan: <T extends ScrubbableSpan>(span: T) => T;
  beforeSendLog: <T extends ScrubbableLog>(log: T) => T;
  beforeSendMetric: <T extends ScrubbableMetric>(metric: T) => T;
};

/** One line for a hook that threw: its name and the error's, never its message. */
const scrubFailed = (hook: string, error: unknown) =>
  logger.warn(`[SENTRY] ${hook} threw; nothing unscrubbed was sent`, {
    errorName: error instanceof Error ? error.name : typeof error,
  });

/**
 * The hooks, each guarded (#256, ADR-0091). An error event, a log or a metric whose
 * scrubber throws is dropped. A span cannot be: the SDK sends it unmodified when
 * its hook throws or returns nothing. So it goes out as its ids and times alone,
 * named "[scrub failed]", with no attributes and no links.
 */
export const guardScrubHooks = ({
  beforeSend,
  beforeSendSpan,
  beforeSendLog,
  beforeSendMetric,
}: ScrubHooks) => ({
  beforeSend: <T extends ScrubbableEvent>(event: T): T | null => {
    try {
      return beforeSend(event);
    } catch (error) {
      scrubFailed("beforeSend", error);
      return null;
    }
  },
  beforeSendSpan: <T extends ScrubbableSpan & { links?: unknown }>(
    span: T,
  ): T => {
    try {
      return beforeSendSpan(span);
    } catch (error) {
      scrubFailed("beforeSendSpan", error);
      span.name = "[scrub failed]";
      span.attributes = {};
      delete span.links;
      return span;
    }
  },
  beforeSendLog: <T extends ScrubbableLog>(log: T): T | null => {
    try {
      return beforeSendLog(log);
    } catch (error) {
      scrubFailed("beforeSendLog", error);
      return null;
    }
  },
  beforeSendMetric: <T extends ScrubbableMetric>(metric: T): T | null => {
    try {
      return beforeSendMetric(metric);
    } catch (error) {
      scrubFailed("beforeSendMetric", error);
      return null;
    }
  },
});

/** Every hook `Sentry.init` takes, as one object, so none is left out of it. */
export const SENTRY_SCRUB_HOOKS = guardScrubHooks({
  beforeSend: scrubSentryEvent,
  beforeSendSpan: scrubSentrySpan,
  beforeSendLog: scrubSentryLog,
  beforeSendMetric: scrubSentryMetric,
});

/**
 * What the SDK may collect on its own: nothing. Sentry 11 replaced `sendDefaultPii`
 * with this option, and every category it leaves unset is on, bound query
 * parameters and queue arguments included. Each is named, so the choice is written
 * down rather than inherited from a default (sentry-11-data-collection D-02,
 * ADR-0071). The type has every category as required, so one that an update adds
 * fails typecheck until it is named here (#307). The scrubber above still runs on
 * what the app passes itself.
 */
export const SENTRY_DATA_COLLECTION: ExhaustiveDataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  // Lines of our own source around each stack frame, not request data; 5 is 11's
  // default (10 sent 7).
  frameContextLines: 5,
};
