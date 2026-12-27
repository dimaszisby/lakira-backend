import { afterEach, describe, expect, it, jest } from "@jest/globals";
import {
  SpanKind,
  SpanStatusCode,
  type Attributes,
  type Span,
} from "@opentelemetry/api";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import {
  createScrubbingExporter,
  scrubSpan,
} from "@/telemetry/scrubbing-exporter.js";
import logger from "@/utils/logger.js";

/** #241, ADR-0150: what leaves of a trace's step, whatever a library put in it. */
const SECRETS =
  "person@example.com S3cret-token 203.0.113.9 SELECT * FROM users";

/** One real step through the gate, as the SDK makes it. */
const sent = (
  name: string,
  kind: SpanKind,
  attributes: Attributes,
  act: (span: Span) => void = () => undefined,
) => {
  const memory = new InMemorySpanExporter();
  const report = jest.fn();
  new TracerProvider({
    spanProcessors: [
      new SimpleSpanProcessor({
        exporter: createScrubbingExporter(memory, report),
      }),
    ],
  })
    .getTracer("test")
    .startActiveSpan(name, { kind, attributes }, (span) => {
      act(span);
      span.end();
    });
  const [span] = memory.getFinishedSpans();
  return span!;
};

describe("the telemetry filter (#241, ADR-0150)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("keeps the listed attributes and drops every other", () => {
    const span = sent(SECRETS, SpanKind.SERVER, {
      "http.request.method": "GET",
      "http.route": "/api/v1/metrics/:id",
      "http.response.status_code": 200,
      "http.request.method_original": SECRETS,
      "url.path": "/nothing/person@example.com",
      "url.query": "email=person@example.com",
      "url.full": `https://x.example/?q=${SECRETS}`,
      "client.address": "203.0.113.9",
      "network.peer.address": "203.0.113.9",
      "user_agent.original": SECRETS,
      // The caller's Host header.
      "server.address": "evil.example",
      "server.port": 80,
      "a.name.an.upgrade.adds": SECRETS,
    });

    expect(span.name).toBe("GET /api/v1/metrics/:id");
    expect(span.attributes).toEqual({
      "http.request.method": "GET",
      "http.route": "/api/v1/metrics/:id",
      "http.response.status_code": 200,
    });
  });

  it("keeps a database step's operation, never its statement", () => {
    const postgres = {
      "db.system.name": "postgresql",
      "db.namespace": "app",
      "db.query.text": SECRETS,
      "server.address": "db.internal",
      "server.port": 5432,
    };
    const kept = {
      "db.system.name": "postgresql",
      "db.namespace": "app",
      "server.address": "db.internal",
      "server.port": 5432,
    };

    const query = sent("pg.query:SELECT app", SpanKind.CLIENT, postgres);
    expect(query.name).toBe("postgresql SELECT");
    expect(query.attributes).toEqual({
      ...kept,
      "db.operation.name": "SELECT",
    });

    // A statement for a name, which a library or a named query can give.
    const named = sent(`pg.query:${SECRETS}`, SpanKind.CLIENT, postgres);
    expect(named.name).toBe("postgresql");
    expect(named.attributes).toEqual(kept);

    expect(sent("pg.connect", SpanKind.CLIENT, postgres).name).toBe(
      "pg.connect",
    );
    expect(
      sent("redis-GET", SpanKind.CLIENT, {
        "db.system.name": "redis",
        "db.operation.name": "GET",
        "db.query.text": "GET cursor:metrics:q:person@example.com",
      }).name,
    ).toBe("redis GET");
  });

  it("cleans what it keeps, in a name, a value and a list", () => {
    const span = sent("publish for person@example.com", SpanKind.PRODUCER, {
      "server.address": "203.0.113.9",
      "messaging.destination": "jobs-person@example.com",
      "messaging.operation": ["Bearer abcdefgh12345678", "ok"],
    });

    expect(span.name).toBe("publish for [email]");
    expect(span.attributes).toEqual({
      "server.address": "[address]",
      "messaging.destination": "[email]",
      "messaging.operation": ["Bearer [token]", "ok"],
    });
  });

  it("keeps an error's type, never its message, its stack or another event", () => {
    const span = sent("work", SpanKind.INTERNAL, {}, (active) => {
      active.recordException(new TypeError(SECRETS));
      active.addEvent(SECRETS, { note: SECRETS });
      active.addLink({
        context: active.spanContext(),
        attributes: { note: SECRETS },
      });
      active.setStatus({ code: SpanStatusCode.ERROR, message: SECRETS });
    });

    expect(span.status).toEqual({ code: SpanStatusCode.ERROR });
    expect(
      span.events.map(({ name, attributes }) => [name, attributes]),
    ).toEqual([["exception", { "exception.type": "TypeError" }]]);
    expect(span.links).toEqual([{ context: span.spanContext() }]);
    expect(
      JSON.stringify([span.name, span.attributes, span.events]),
    ).not.toMatch(/S3cret|example\.com|203\.0/);
  });

  it("drops a step it fails on, sends the rest, and says so once", () => {
    const warn = jest.spyOn(logger, "warn").mockReturnValue(logger);
    const memory = new InMemorySpanExporter();
    const report = jest.fn();
    const exporter = createScrubbingExporter(memory, report, (span) => {
      if (span.name === "bad") throw new RangeError(SECRETS);
      return scrubSpan(span);
    });
    const tracer = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    }).getTracer("test");
    for (const name of ["bad", "good", "bad"]) tracer.startSpan(name).end();

    expect(memory.getFinishedSpans().map(({ name }) => name)).toEqual(["good"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual([
      expect.stringContaining("which was dropped"),
      { errorName: "RangeError" },
    ]);
  });
});
