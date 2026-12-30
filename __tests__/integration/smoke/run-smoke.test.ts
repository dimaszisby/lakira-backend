import { spawn } from "child_process";
import http from "http";
import net from "net";
import path from "path";
import {
  describe,
  it,
  expect,
  jest,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "@jest/globals";
import { createApp } from "@/app.js";
import { buildWiredFeatures } from "@/composition/features.js";
import { env } from "@/config/envManager.js";
import app from "@/server.js";
import { redisClient } from "@/utils/redis-client.js";
import { api, authHeader, createTestUser } from "../helpers/test-utils.js";

/**
 * Runs the deploy smoke suite (`npm run test:smoke`) as CI runs it: the script itself, in
 * its own process, over HTTP against the real app (ADR-0095). Supertest would skip the
 * cookie handling the session depends on. The spawn is asynchronous: the server lives in
 * this process, and a synchronous spawn would block it from answering.
 */
const SCRIPT = path.resolve("tests/smoke/run-smoke.mjs");
const JWT_PATTERN = /eyJ[\w-]+\.[\w-]+\.[\w-]+/;

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  baseUrl = `http://127.0.0.1:${port}/api/v1`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  // The test environment does not connect Redis; /ready would report it failed.
  jest.spyOn(redisClient, "ping").mockResolvedValue("PONG");
});

afterEach(() => {
  jest.restoreAllMocks();
});

type SmokeRun = { code: number | null; output: string };

const runSmoke = (env: Record<string, string>) =>
  new Promise<SmokeRun>((resolve, reject) => {
    // Nothing is inherited: the runner needs only what each case gives it, and an
    // inherited CI=true (GitHub Actions sets it for this suite too) would make it refuse
    // to skip. A case sets CI itself when that is what it tests.
    const child = spawn(process.execPath, [SCRIPT], {
      env: {
        SMOKE_BASE_URL: baseUrl,
        SMOKE_WAIT_TIMEOUT_MS: "5000",
        LOG_LEVEL: "info",
        ...env,
      },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });

/** The steps of the signed-in session, after the four checks that need no account. */
const SESSION = [
  "session: log in",
  "session: refresh with the cookie",
  "session: read the profile",
  // example-domain:start
  "session: create a metric",
  "session: delete the metric",
  // example-domain:end
  "session: log out",
  "session: the logged-out cookie is refused",
];

describe("tests/smoke/run-smoke.mjs against the real app", () => {
  it("passes every check and the whole session, and logs nothing secret", async () => {
    const { token, payload } = await createTestUser();

    const { code, output } = await runSmoke({
      SMOKE_EMAIL: payload.email,
      SMOKE_PASSWORD: payload.password,
    });

    expect(output).toContain(`all ${4 + SESSION.length} checks passed`);
    expect(code).toBe(0);
    // A browser would send the cookie to logout (ADR-0096).
    expect(output).toContain("its path covers /auth/logout");
    for (const step of SESSION) {
      expect(output).toContain(`PASS  ${step}`);
    }
    expect(output).not.toContain(payload.password);
    expect(output).not.toContain(payload.email);
    expect(output).not.toMatch(JWT_PATTERN);
    expect(output).not.toMatch(/_refresh=/);

    // example-domain:start
    // The metric it created is gone.
    const list = await api
      .get("/api/v1/metrics")
      .set("Authorization", authHeader(token));
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(0);
    // example-domain:end
  }, 30_000);

  it("fails on a wrong password, naming the log-in step", async () => {
    const { payload } = await createTestUser();

    const { code, output } = await runSmoke({
      SMOKE_EMAIL: payload.email,
      SMOKE_PASSWORD: "not-the-password-1A!",
    });

    expect(code).toBe(1);
    expect(output).toContain("FAIL  session: log in");
    expect(output).toContain(`${SESSION.length - 1} later step(s) not run`);
    expect(output).not.toContain("not-the-password-1A!");
  }, 30_000);

  it("skips the session outside CI when no credentials are set", async () => {
    const { code, output } = await runSmoke({});

    expect(code).toBe(0);
    expect(output).toContain("SKIP  session");
    expect(output).toContain("all 4 checks passed");
  }, 30_000);

  // ADR-0141: the API answers 200 without a Redis it does not require. A deploy whose Redis
  // is down is still a failed one.
  it("fails, naming Redis, when the API is ready without it", async () => {
    jest.spyOn(redisClient, "ping").mockRejectedValue(new Error("not ready"));
    jest.replaceProperty(env, "REDIS_REQUIRED", false);
    const degraded = http.createServer(createApp(buildWiredFeatures()));
    await new Promise<void>((resolve) =>
      degraded.listen(0, "127.0.0.1", resolve),
    );
    const { port } = degraded.address() as net.AddressInfo;
    const url = `http://127.0.0.1:${port}/api/v1`;

    try {
      expect((await fetch(`${url}/ready`)).status).toBe(200);
      const { code, output } = await runSmoke({ SMOKE_BASE_URL: url });

      expect(code).toBe(1);
      expect(output).toContain("unhealthy dependencies: redis=fail");
    } finally {
      await new Promise((resolve) => degraded.close(resolve));
    }
  }, 30_000);

  // #447 H70: while a deploy rolls out, a connection can drop between two good answers. The wait
  // for the new release failed the whole check on the first one.
  describe("while it waits for the new release", () => {
    const RELEASE = "0123abc";

    /** Answers as the old release once, then drops `drops` connections, then as the new one. */
    const runAgainstRollout = async (drops: number) => {
      let healthCalls = 0;
      const rollout = http.createServer((req, res) => {
        const json = (status: number, body: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(body));
        };
        if (req.url === "/api/v1/health") {
          healthCalls += 1;
          if (healthCalls > 1 && healthCalls <= 1 + drops) {
            req.socket.destroy();
            return;
          }
          const release = healthCalls === 1 ? "old" : RELEASE;
          json(200, { status: "ok", environment: "staging", release });
        } else if (req.url === "/api/v1/ready") {
          json(200, { status: "ok", checks: { database: "ok", redis: "ok" } });
        } else {
          json(401, {});
        }
      });
      await new Promise<void>((resolve) =>
        rollout.listen(0, "127.0.0.1", resolve),
      );
      const { port } = rollout.address() as net.AddressInfo;
      try {
        return await runSmoke({
          SMOKE_BASE_URL: `http://127.0.0.1:${port}`,
          SMOKE_EXPECTED_RELEASE: RELEASE,
        });
      } finally {
        await new Promise((resolve) => rollout.close(resolve));
      }
    };

    it("tries again after a dropped connection", async () => {
      const { code, output } = await runAgainstRollout(1);

      expect(output).toContain(
        `PASS  deployed release matches expected commit (release=${RELEASE})`,
      );
      expect(output).toContain("all 4 checks passed");
      expect(code).toBe(0);
    }, 30_000);

    it("fails when its time runs out, naming the last error", async () => {
      const { code, output } = await runAgainstRollout(Infinity);

      expect(code).toBe(1);
      expect(output).toMatch(
        /release never matched "0123abc" within 5000ms — last seen: fetch failed \(\w+\)/,
      );
    }, 30_000);
  });

  it("refuses to run in CI without the credentials", async () => {
    const { code, output } = await runSmoke({
      CI: "true",
      SMOKE_EXPECTED_RELEASE: "any",
    });

    expect(code).toBe(1);
    expect(output).toContain(
      "SMOKE_EMAIL and SMOKE_PASSWORD are required in CI",
    );
  }, 30_000);

  it("refuses one credential without the other", async () => {
    const { code, output } = await runSmoke({ SMOKE_EMAIL: "a@example.com" });

    expect(code).toBe(1);
    expect(output).toContain("SMOKE_EMAIL and SMOKE_PASSWORD go together");
  }, 30_000);
});
