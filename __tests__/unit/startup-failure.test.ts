import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { LOOPBACK } from "../helpers/request.js";

/**
 * #457, with #463 G60. A process that cannot start says why in its log, and reports it to Sentry
 * before it exits: the platform restarts it, and stdout alone said why (ADR-0103, decision 6).
 *
 * Both real entry points run, each in a process of its own, with nothing listening on their
 * database's or Redis's port. Redis keeps logging its failed connects while the report is on its
 * way, and a stand-in Sentry answers slowly, so the last lines land inside the final flush.
 */
const ROOT = path.resolve(__dirname, "../..");
const SENTRY_ANSWERS_AFTER_MS = 600;

type Report = {
  tags?: Record<string, string>;
  exception?: { values?: { type?: string }[] };
};

const listen = async (server: http.Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  return (server.address() as AddressInfo).port;
};

const close = (server: http.Server) =>
  new Promise((resolve) => server.close(resolve));

/** The error events of an envelope: a line of headers, then a header and a payload an item. */
const reportsIn = (envelope: string): Report[] => {
  const lines = envelope.split("\n");
  return lines.flatMap((line, i) =>
    /^\{.*"type":"event"/.test(line) && lines[i + 1]?.includes('"exception"')
      ? [JSON.parse(lines[i + 1]) as Report]
      : [],
  );
};

describe("a process that cannot start", () => {
  let sentry: http.Server;
  let sentryPort: number;
  let closedPort: number;
  /** A folder with no .env file in it. */
  let cwd: string;
  const received = new Map<string, Report[]>();

  beforeAll(async () => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "startup-failure-"));
    sentry = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks);
        const text = (
          req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw
        ).toString();
        // Each process has a project of its own: /api/<project>/envelope/.
        const project = req.url?.split("/")[2] ?? "";
        const reports = received.get(project) ?? [];
        received.set(project, [...reports, ...reportsIn(text)]);
        setTimeout(() => res.end("{}"), SENTRY_ANSWERS_AFTER_MS);
      });
    });
    sentryPort = await listen(sentry);
    const unused = http.createServer();
    closedPort = await listen(unused);
    await close(unused);
  });

  afterAll(async () => {
    sentry.closeAllConnections();
    await close(sentry);
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  const start = async (
    entry: string,
    project: string,
    settings: Record<string, string> = {},
  ) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        require.resolve("tsx"),
        path.join(ROOT, "src", `${entry}.ts`),
      ],
      {
        cwd,
        // A process that never exits fails its test, rather than keeping Jest from ending.
        timeout: 20_000,
        killSignal: "SIGKILL",
        env: {
          TSX_TSCONFIG_PATH: path.join(ROOT, "tsconfig.json"),
          NODE_ENV: "development",
          APP_NAME: "startup-failure",
          JWT_SECRET: "a-secret-of-more-than-32-characters-for-this-test",
          DB_HOST: LOOPBACK,
          DB_PORT: String(closedPort),
          DB_NAME: "none",
          DB_USER: "none",
          DB_PASSWORD: "none",
          DEVELOPMENT_DATABASE_URL: `postgres://none:none@${LOOPBACK}:${closedPort}/none`,
          REDIS_HOST: LOOPBACK,
          REDIS_PORT: String(closedPort),
          RABBITMQ_ENABLED: "true",
          RABBITMQ_HOST: LOOPBACK,
          RABBITMQ_PORT: String(closedPort),
          EMAIL_PROVIDER: "console",
          SENTRY_DSN: `http://key@${LOOPBACK}:${sentryPort}/${project}`,
          ...settings,
        },
      },
    );
    const out: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => out.push(chunk));
    const code = await new Promise((resolve) => child.on("close", resolve));
    return { code, output: Buffer.concat(out).toString() };
  };

  it.each([
    ["server", "api", "1"],
    ["worker", "worker", "2"],
  ])(
    "%s reports it once, tagged %s, and exits 1",
    async (entry, processName, project) => {
      const { code, output } = await start(entry, project);

      // Development prints an error's stack in place of the line's own text.
      expect(output).toContain("SequelizeConnectionRefusedError");
      expect(output).not.toContain("write after end");
      expect(received.get(project)).toEqual([
        expect.objectContaining({
          tags: expect.objectContaining({
            phase: "startup",
            process: processName,
          }),
        }),
      ]);
      expect(code).toBe(1);
    },
    30_000,
  );

  // #510: said at every start, before anything connects.
  it.each([
    ["server", "3"],
    ["worker", "4"],
  ])(
    "%s says first, in production, that Redis and RabbitMQ are in clear text",
    async (entry, project) => {
      const { output } = await start(entry, project, {
        NODE_ENV: "production",
        PRODUCTION_DATABASE_URL: `postgres://none:none@${LOOPBACK}:${closedPort}/none`,
        REDIS_HOST: "redis.invalid",
        RABBITMQ_HOST: "rabbitmq.invalid",
        RABBITMQ_USER: "svc",
        RABBITMQ_PASSWORD: "Str0ngPw",
        EMAIL_PROVIDER: "resend",
        RESEND_API_KEY: "none",
        FRONTEND_VERIFY_URL: "https://app.example.com/verify",
        FRONTEND_RESET_URL: "https://app.example.com/reset",
        FRONTEND_INVITE_URL: "https://app.example.com/invite",
        FRONTEND_EMAIL_CHANGE_URL: "https://app.example.com/confirm",
      });

      expect(output.match(/\[CONFIG\] (\w+)/g)).toEqual([
        "[CONFIG] REDIS_HOST",
        "[CONFIG] RABBITMQ_HOST",
      ]);
    },
    30_000,
  );
});
