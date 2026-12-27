import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { startEntry } from "../../helpers/entry-process.js";
import {
  startOtlpCollector,
  type OtlpCollector,
} from "../../helpers/otlp-collector.js";
import { LOOPBACK } from "../../helpers/request.js";

/**
 * #241, ADR-0149 and ADR-0150: the real preload and SDK, in a process of their own, around the
 * app's middleware, logger, Sentry and shutdown. What is checked is what arrived at a collector.
 */
const SMALL_APP = "__tests__/unit/telemetry/fixtures/small-app.ts";
const TRACE_ID = /"trace_id":"([0-9a-f]{32})"/;
// The caller's own: sampled, and with an id that would be easy to find again.
const CALLERS_TRACE = "a".repeat(32);

let collector: OtlpCollector;

const get = (
  port: number,
  url: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<number> =>
  new Promise((resolve, reject) => {
    http
      .request(
        {
          host: LOOPBACK,
          port,
          path: url,
          method,
          headers: { ...headers, "x-call-out": `${collector.url}/called` },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        },
      )
      .on("error", reject)
      .end();
  });

type SentryEvent = { contexts?: { trace?: { trace_id?: string } } };

describe("telemetry in a process of its own (#241)", () => {
  let cwd: string;
  let sentry: http.Server;
  let closedPort: number;
  const sentryItems: { type: string; payload: string }[] = [];

  beforeAll(async () => {
    // A folder with no .env file in it.
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "telemetry-"));
    collector = await startOtlpCollector();
    sentry = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks);
        const lines = (
          req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw
        )
          .toString()
          .split("\n");
        lines.forEach((line, i) => {
          const type = /^\{"type":"(\w+)"/.exec(line)?.[1];
          if (type) sentryItems.push({ type, payload: lines[i + 1] ?? "" });
        });
        res.end("{}");
      });
    });
    await new Promise<void>((resolve) => sentry.listen(0, LOOPBACK, resolve));
    const unused = http.createServer();
    await new Promise<void>((resolve) => unused.listen(0, LOOPBACK, resolve));
    closedPort = (unused.address() as AddressInfo).port;
    await new Promise((resolve) => unused.close(resolve));
  });

  afterAll(async () => {
    await collector.close();
    sentry.closeAllConnections();
    await new Promise((resolve) => sentry.close(resolve));
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  const settings = (more: Record<string, string> = {}) => ({
    // Any environment that logs JSON; its metrics go once a minute, and once more as it stops.
    NODE_ENV: "test",
    APP_NAME: "small-app-backend",
    JWT_SECRET: "a-secret-of-more-than-32-characters-for-this-test",
    DB_HOST: LOOPBACK,
    DB_NAME: "none",
    DB_USER: "none",
    DB_PASSWORD: "none",
    TEST_DATABASE_URL: `postgres://none:none@${LOOPBACK}:1/none`,
    OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
    ...more,
  });

  const startSmallApp = async (more?: Record<string, string>) => {
    const app = startEntry(SMALL_APP, { cwd, env: settings(more) });
    const port = Number((await app.printed(/listening on (\d+)\./))[1]);
    return { ...app, port };
  };

  it("sends what happened and nothing about who, and takes nothing from the caller", async () => {
    const app = await startSmallApp({
      OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Basic%20S3cret-key",
      SENTRY_DSN: `http://key@${LOOPBACK}:${(sentry.address() as AddressInfo).port}/1`,
    });
    const hostile = {
      host: "evil.example",
      traceparent: `00-${CALLERS_TRACE}-${"b".repeat(16)}-01`,
      "user-agent": "S3cret-agent",
      cookie: "session=S3cret-cookie",
      authorization: "Bearer S3cret-bearer",
    };

    await get(
      app.port,
      "/api/v1/things/7?email=person@example.com&t=S3cret-query",
      hostile,
    );
    await get(app.port, "/api/v1/things/7/fail", hostile);
    await get(app.port, "/nothing/person@example.com/S3cret-path", hostile);
    await get(app.port, "/api/v1/things", hostile, "PURGE");
    await get(app.port, "/api/v1/health", hostile);
    const { code } = await app.stop();
    expect(code).toBe(0);

    const requests = collector.spans.filter(({ kind }) => kind === 2);
    expect(
      requests.map(({ name, attributes }) => [
        name,
        attributes["http.response.status_code"],
      ]),
    ).toEqual([
      ["GET /api/v1/things/:id", 200],
      ["GET /api/v1/things/:id/fail", 500],
      ["GET", 404],
      // The router's own mount path, and a method no route has, not written out.
      ["HTTP /api/v1/things", 404],
    ]);
    expect(requests[0]!.service).toMatchObject({
      "service.name": "small-app-api",
      "deployment.environment.name": "test",
    });
    expect([...collector.credentials]).toEqual(["Basic S3cret-key"]);

    // An error keeps its type, and nothing else.
    const failed = collector.spans.filter(({ status }) => status.code === 2);
    expect(failed.length).toBeGreaterThan(0);
    for (const { status, events } of failed) {
      expect(status.message).toBe("");
      for (const { name, attributes } of events) {
        expect(name).toBe("exception");
        expect(attributes).toEqual({ "exception.type": "TypeError" });
      }
    }

    const sent = collector.text();
    for (const planted of [
      "S3cret",
      "example.com",
      "evil.example",
      LOOPBACK,
      "PURGE",
      "things/7",
      Buffer.from(CALLERS_TRACE, "hex").toString("latin1"),
    ]) {
      expect({ planted, found: sent.includes(planted) }).toEqual({
        planted,
        found: false,
      });
    }

    // A metric is split by what the app names, never by what a caller does.
    const durations = collector.metrics
      .filter(({ name }) => name === "http.server.request.duration")
      .flatMap(({ points }) => points);
    expect(durations).toHaveLength(4);
    expect(new Set(durations.flatMap((point) => Object.keys(point)))).toEqual(
      new Set([
        "http.request.method",
        "http.response.status_code",
        "http.route",
        "error.type",
      ]),
    );

    // The call out carried no trace of ours, and none of the caller's.
    expect(collector.calls).toHaveLength(1);
    expect(Object.keys(collector.calls[0]!.headers)).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/traceparent|tracestate|baggage|sentry-trace/),
      ]),
    );

    // The log lines and Sentry's error lead to the same traces.
    const line = (text: string) =>
      app
        .output()
        .split("\n")
        .find((entry) => entry.includes(text)) ?? "";
    expect(TRACE_ID.exec(line("inside the handler"))?.[1]).toBe(
      requests[0]!.traceId,
    );
    expect(TRACE_ID.exec(line('"path":"/api/v1/things/7"'))?.[1]).toBe(
      requests[0]!.traceId,
    );
    expect(line("inside the handler")).toMatch(/"span_id":"[0-9a-f]{16}"/);
    const errors = sentryItems.filter(({ type }) => type === "event");
    expect(errors).toHaveLength(1);
    expect(
      (JSON.parse(errors[0]!.payload) as SentryEvent).contexts?.trace?.trace_id,
    ).toBe(requests[1]!.traceId);
    // Sentry traces nothing of its own beside it.
    expect(
      sentryItems.filter(({ type }) => /span|transaction/.test(type)),
    ).toEqual([]);
  }, 60_000);

  it("counts every request when it traces none, and logs no trace id", async () => {
    collector.spans.length = 0;
    collector.metrics.length = 0;
    const app = await startSmallApp({ OTEL_TRACES_SAMPLER_ARG: "0" });
    await get(app.port, "/api/v1/things/7", {
      traceparent: `00-${CALLERS_TRACE}-${"b".repeat(16)}-01`,
    });
    await app.stop();

    expect(collector.spans).toEqual([]);
    expect(
      collector.metrics.find(
        ({ name }) => name === "http.server.request.duration",
      )?.points,
    ).toEqual([
      {
        "http.request.method": "GET",
        "http.route": "/api/v1/things/:id",
        "http.response.status_code": 200,
      },
    ]);
    expect(app.output()).toContain("inside the handler");
    expect(app.output()).not.toMatch(TRACE_ID);
  }, 60_000);

  it("answers and stops in time when nothing listens at the address", async () => {
    const app = await startSmallApp({
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://${LOOPBACK}:${closedPort}`,
    });
    await expect(get(app.port, "/api/v1/things/7")).resolves.toBe(200);
    const { code, ms } = await app.stop();

    expect(code).toBe(0);
    // Its flush has 2 s; the whole stop has 25.
    expect(ms).toBeLessThan(8_000);
  }, 60_000);

  it("warns once, with the reason, when the collector refuses both signals", async () => {
    collector.answerWith(401);
    const app = await startSmallApp();
    await expect(get(app.port, "/api/v1/things/7")).resolves.toBe(200);
    await app.stop();
    collector.answerWith(200);

    expect(app.output().match(/not taking data \(\w+\)/g)).toEqual([
      "not taking data (401)",
    ]);
  }, 60_000);

  // Every module Node is asked for, with a line for each of OpenTelemetry's.
  const WATCH = `import { registerHooks } from "node:module";
registerHooks({ resolve(specifier, context, next) {
  const found = next(specifier, context);
  if (/@opentelemetry|in-the-middle/.test(found.url)) console.log("LOADED " + found.url);
  return found;
} });`;

  it.each([
    ["with no address, nothing but its API package", "", false],
    ["with an address, its SDK", "set", true],
  ])(
    "loads %s",
    async (_label, address, expected) => {
      fs.writeFileSync(path.join(cwd, "watch.mjs"), WATCH);
      const app = startEntry(SMALL_APP, {
        cwd,
        env: settings({
          OTEL_EXPORTER_OTLP_ENDPOINT: address && collector.url,
          NODE_OPTIONS: `--import ${path.join(cwd, "watch.mjs")}`,
        }),
      });
      await app.printed(/listening on (\d+)\./);
      await app.stop();

      const loaded = [
        ...new Set(
          [
            ...app
              .output()
              .matchAll(/^LOADED .*node_modules\/(@[^/]+\/[^/]+|[^/]+)/gm),
          ].map((match) => match[1]),
        ),
      ];
      if (expected) {
        expect(loaded).toEqual(
          expect.arrayContaining([
            "@opentelemetry/sdk-trace",
            "import-in-the-middle",
          ]),
        );
      } else {
        expect(loaded).toEqual(["@opentelemetry/api"]);
      }
    },
    60_000,
  );

  it("the API and the worker say so when they have an address and no preload", async () => {
    const env = {
      ...settings(),
      NODE_ENV: "development",
      DEVELOPMENT_DATABASE_URL: `postgres://none:none@${LOOPBACK}:${closedPort}/none`,
      DB_PORT: String(closedPort),
      REDIS_HOST: LOOPBACK,
      REDIS_PORT: String(closedPort),
      RABBITMQ_ENABLED: "true",
      RABBITMQ_HOST: LOOPBACK,
      RABBITMQ_PORT: String(closedPort),
      EMAIL_PROVIDER: "console",
    };
    // Each ends by itself: there is no database.
    const said = await Promise.all(
      ["src/server.ts", "src/worker.ts"].flatMap((entry) =>
        [[], ["src/instrument.ts"]].map(async (preloads) => {
          const run = startEntry(entry, { cwd, env, preloads });
          await run.exited;
          return [
            entry,
            preloads.length,
            run.output().includes("but no traces or metrics are sent"),
          ];
        }),
      ),
    );

    expect(said).toEqual([
      ["src/server.ts", 0, true],
      ["src/server.ts", 1, false],
      ["src/worker.ts", 0, true],
      ["src/worker.ts", 1, false],
    ]);
  }, 60_000);
});
