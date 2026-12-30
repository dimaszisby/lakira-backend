import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { APP_NAME } from "@/config/app-name.js";
import { env } from "@/config/envManager.js";
import { METRIC_ATTRIBUTES } from "@/telemetry/metric-views.js";
import { SPAN_ATTRIBUTES } from "@/telemetry/scrubbing-exporter.js";
import { startEntry } from "../../helpers/entry-process.js";
import {
  startOtlpCollector,
  type OtlpCollector,
  type ReceivedSpan,
} from "../../helpers/otlp-collector.js";
import {
  metricsNamedIn,
  prometheusNames,
  tableNames,
} from "../../helpers/observability-files.js";
import { LOOPBACK } from "../../helpers/request.js";

/**
 * #241: the real API and the real worker, each in a process of its own, against the suite's
 * database, Redis and broker, sending to a collector of the test's. A person registers, signs in
 * and asks for an organization's members, and the worker sends the verification email.
 */
const describeRedis = env.ENABLE_REDIS_INTEGRATION ? describe : describe.skip;

describeRedis("traces and metrics of the real app (#241)", () => {
  const EMAIL = `telemetry-${randomUUID()}@example.com`;
  const PASSWORD = "Telemetry-Passw0rd!";
  let cwd: string;
  let collector: OtlpCollector;
  let accessToken: string;
  const answers: [string, number][] = [];

  const named = (name: string): ReceivedSpan =>
    collector.spans.find((span) => span.name === name) ??
    (() => {
      throw new Error(
        `No step "${name}" in ${JSON.stringify(collector.spans.map((span) => span.name))}`,
      );
    })();
  /** The names of the other steps of the trace that `name` belongs to. */
  const stepsOf = (name: string): string[] => {
    const { traceId, spanId } = named(name);
    return collector.spans
      .filter((span) => span.traceId === traceId && span.spanId !== spanId)
      .map((span) => span.name);
  };

  /** The job this registration queued. The queue is the suite's, so it can hold others' too. */
  const ownJob = (): ReceivedSpan | undefined => {
    const request = collector.spans.find(
      ({ name }) => name === "POST /api/v1/auth/register",
    );
    const published = collector.spans.find(
      ({ traceId, name }) =>
        traceId === request?.traceId && name.startsWith("publish "),
    );
    const id = published?.attributes["messaging.message_id"];
    return collector.spans.find(
      ({ kind, attributes }) =>
        kind === 5 && id && attributes["messaging.message_id"] === id,
    );
  };

  beforeAll(async () => {
    // A folder with no .env file in it.
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "telemetry-app-"));
    collector = await startOtlpCollector();
    const settings = {
      // Not `test`, where the app doesn't use Redis.
      NODE_ENV: "development",
      APP_NAME,
      PORT: "0",
      JWT_SECRET: "a-secret-of-more-than-32-characters-for-this-test",
      DB_HOST: env.DB_HOST,
      DB_PORT: String(env.DB_PORT),
      DB_NAME: env.DB_NAME,
      DB_USER: env.DB_USER,
      DB_PASSWORD: env.DB_PASSWORD,
      REDIS_HOST: env.REDIS_HOST,
      REDIS_PORT: String(env.REDIS_PORT),
      ...(env.REDIS_PASSWORD && { REDIS_PASSWORD: env.REDIS_PASSWORD }),
      // A limit counted in Redis would refuse a run repeated within the hour.
      DISABLE_RATE_LIMITING: "true",
      RABBITMQ_ENABLED: "true",
      RABBITMQ_HOST: env.RABBITMQ_HOST,
      RABBITMQ_PORT: String(env.RABBITMQ_PORT),
      RABBITMQ_USER: env.RABBITMQ_USER,
      RABBITMQ_PASSWORD: env.RABBITMQ_PASSWORD,
      RABBITMQ_VHOST: env.RABBITMQ_VHOST,
      EMAIL_PROVIDER: "console",
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
    };
    const worker = startEntry("src/worker.ts", { cwd, env: settings });
    const api = startEntry("src/server.ts", {
      cwd,
      env: { ...settings, PORT: String(await freePort()) },
    });
    const [, port] = await api.printed(/running on port (\d+)/);
    await worker.printed(/Waiting for messages/);

    const call = async (
      method: string,
      url: string,
      body?: Record<string, string>,
    ) => {
      const res = await fetch(`http://${LOOPBACK}:${port}/api/v1${url}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(accessToken && { authorization: `Bearer ${accessToken}` }),
        },
        body: body && JSON.stringify(body),
      });
      answers.push([
        `${method} ${url.replace(/[0-9a-f-]{36}/, ":id")}`,
        res.status,
      ]);
      return (await res.json()) as { data?: { token?: string } };
    };
    await call("POST", "/auth/register", {
      email: EMAIL,
      username: `t${randomUUID().slice(0, 8)}`,
      password: PASSWORD,
      passwordConfirmation: PASSWORD,
    });
    const login = await call("POST", "/auth/login", {
      email: EMAIL,
      password: PASSWORD,
    });
    accessToken = login.data?.token ?? "";
    await call("GET", "/organizations?limit=5");
    await call("GET", `/organizations/${randomUUID()}/members`);

    // The job is over once its step arrives. Stopping sends what is left.
    await collector.until(ownJob);
    const stopped = await Promise.all([api.stop(), worker.stop()]);
    expect(stopped.map(({ code }) => code)).toEqual([0, 0]);
  }, 90_000);

  afterAll(async () => {
    await collector.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  it("answers as it does without telemetry", () => {
    expect(accessToken).not.toBe("");
    expect(answers).toEqual([
      ["POST /auth/register", 201],
      ["POST /auth/login", 200],
      ["GET /organizations?limit=5", 200],
      ["GET /organizations/:id/members", 403],
    ]);
  });

  it("shows a request's route, and its database, Redis and queue steps", () => {
    const { attributes, service } = named(
      "GET /api/v1/organizations/:id/members",
    );
    expect(attributes).toEqual({
      "http.request.method": "GET",
      "http.route": "/api/v1/organizations/:id/members",
      "http.response.status_code": 403,
    });
    expect(service["service.name"]).toMatch(/-api$/);
    expect(stepsOf("GET /api/v1/organizations/:id/members")).toEqual(
      expect.arrayContaining(["postgresql SELECT"]),
    );
    // The login lockout counts in Redis.
    expect(stepsOf("POST /api/v1/auth/login")).toEqual(
      expect.arrayContaining([expect.stringMatching(/^redis [A-Z]+$/)]),
    );
    expect(stepsOf("POST /api/v1/auth/register")).toEqual(
      expect.arrayContaining([
        "postgresql INSERT",
        "postgresql COMMIT",
        expect.stringMatching(/^publish .*jobs$/),
      ]),
    );
  });

  it("shows the job in the worker, with its database steps under it", () => {
    const job = ownJob();
    expect(job?.name).toMatch(/send-verification-email process$/);
    expect(job?.service["service.name"]).toMatch(/-worker$/);
    expect(
      collector.spans
        .filter(({ parentSpanId }) => parentSpanId === job?.spanId)
        .map(({ name }) => name),
    ).toEqual(expect.arrayContaining(["postgresql INSERT"]));
  });

  it("sends only what is on the two lists", () => {
    const names = (sets: Record<string, unknown>[]) =>
      [...new Set(sets.flatMap((set) => Object.keys(set)))].sort();

    expect(
      names(collector.spans.map(({ attributes }) => attributes)).filter(
        (name) => !SPAN_ATTRIBUTES.includes(name),
      ),
    ).toEqual([]);
    expect(
      names(collector.metrics.flatMap(({ points }) => points)).filter(
        (name) => !METRIC_ATTRIBUTES.includes(name),
      ),
    ).toEqual([]);

    const sent = collector.text();
    for (const planted of [
      EMAIL,
      EMAIL.split("@")[0],
      PASSWORD,
      accessToken,
      LOOPBACK,
      "FROM ",
    ]) {
      expect(sent).not.toContain(planted);
    }
  });

  it("sends every metric that the dashboard and the alerts name, and none the reference page leaves out", () => {
    const documented = tableNames("Metrics");
    expect(
      collector.metrics
        .map(({ name }) => name)
        .filter((name) => !documented.includes(name)),
    ).toEqual([]);

    const received = new Set(collector.metrics.flatMap(prometheusNames));
    const wanted = metricsNamedIn("dashboard", "alerts");

    expect(wanted.length).toBeGreaterThan(5);
    expect(wanted.filter((name) => !received.has(name))).toEqual([]);
    // Sequelize's own pool, from both processes.
    for (const process of ["-api", "-worker"]) {
      const pool = collector.metrics.find(
        ({ name, service }) =>
          name === "db.client.connection.count" &&
          String(service["service.name"]).endsWith(process),
      );
      expect(pool?.points).toEqual([
        { "db.client.connection.state": "used" },
        { "db.client.connection.state": "idle" },
      ]);
    }
  });
});

const freePort = async (): Promise<number> => {
  const { createServer } = await import("node:net");
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
};
