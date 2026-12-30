// example-domain:start
import { jest } from "@jest/globals";
// example-domain:end
import express from "express";
import { models } from "@/infrastructure/db/models.js";
import {
  api,
  authHeader,
  // example-domain:start
  createMetric,
  createMetricLog,
  // example-domain:end
  createTestUser,
} from "../helpers/test-utils.js";
import request from "../../helpers/request.js";
import {
  failOnMissingAnswers,
  missingFromSpec,
} from "../helpers/answers-in-the-spec.js";

/**
 * #436 J21 and J25: answers the spec left out, each asked for. `jest.setup.ts` holds
 * every request here to the spec, as it does in every integration test.
 */
// example-domain:start
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000099";
// example-domain:end

describe("a login by a user with no active organization", () => {
  it("answers 403", async () => {
    const { payload, user } = await createTestUser();
    await models.Membership.update(
      { status: "removed" },
      { where: { userId: user.id } },
    );

    const res = await api
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });

    expect(res.status).toBe(403);
  });
});

// example-domain:start
// The clock is held, so each generator makes what is already there. The categories'
// case is in `metric-category.test.ts`.
describe("dummy data that is already there", () => {
  const NOW = Date.now();
  afterEach(() => jest.restoreAllMocks());

  it("answers 409 on POST /metrics/dummy", async () => {
    const { token } = await createTestUser();
    await createMetric(token, { name: `Dummy Metric ${NOW}-0` });
    jest.spyOn(Date, "now").mockReturnValue(NOW);

    const res = await api
      .post("/api/v1/metrics/dummy")
      .set("Authorization", authHeader(token))
      .send({ count: 1 });

    expect(res.status).toBe(409);
  });

  it("answers 409 on POST /metric-logs/{metricId}/dummy", async () => {
    const { token } = await createTestUser();
    const { metric } = await createMetric(token);
    await createMetricLog(token, metric.id, {
      loggedAt: new Date(NOW).toISOString(),
    });
    jest.spyOn(Date, "now").mockReturnValue(NOW);
    // The first log lands 15 days back, where nothing is; the second on the one above.
    const random = jest.spyOn(Math, "random").mockReturnValue(0);
    for (let i = 0; i < 3; i++) random.mockReturnValueOnce(0.5);

    const res = await api
      .post(`/api/v1/metric-logs/${metric.id}/dummy`)
      .set("Authorization", authHeader(token))
      .send({ count: 2 });

    expect(res.status).toBe(409);
    // All or none (#437 J49): the first was kept when each was saved on its own.
    expect(
      await models.MetricLog.count({ where: { metricId: metric.id } }),
    ).toBe(1);
  });
});
// example-domain:end

describe("a GET sent the ETag of its last answer", () => {
  it.each(["/organizations", "/auth/profile", "/admin/_ping"])(
    "answers 304 on %s, with the ETag and no body",
    async (route) => {
      const { token } = await createTestUser();
      const get = () =>
        api.get(`/api/v1${route}`).set("Authorization", authHeader(token));

      const first = await get();
      expect(first.status).toBe(200);
      const second = await get().set("If-None-Match", first.headers.etag);

      expect(second.status).toBe(304);
      expect(second.headers.etag).toBe(first.headers.etag);
      expect(second.text).toBe("");
    },
  );
});

// Its body holds the time, so no ETag of its own matches twice.
describe("a probe sent If-None-Match: *", () => {
  it("answers 304 with no body", async () => {
    const res = await api.get("/api/v1/health").set("If-None-Match", "*");

    expect(res.status).toBe(304);
    expect(res.text).toBe("");
  });
});

describe("the check itself", () => {
  // `jest.setup.ts` runs `failOnMissingAnswers` after each test. Called here first, it
  // finds what this request left, and leaves nothing for that run.
  it("watches every request a test sends", async () => {
    const teapot = express().get("/api/v1/health", (_req, res) => {
      res.sendStatus(418);
    });

    await request(teapot).get("/api/v1/health");

    expect(failOnMissingAnswers).toThrow("GET /health answered 418");
    expect(failOnMissingAnswers).not.toThrow();
  });

  const answer = (method: string, url: string, status: number) =>
    missingFromSpec({ method, url: `/api/v1${url}`, status });

  it("names an operation and a status its spec leaves out", () => {
    expect(answer("GET", "/organizations?limit=1", 418)).toBe(
      "GET /organizations answered 418",
    );
  });

  // example-domain:start
  it("reads the route the router would, not a parameter that also fits", () => {
    expect(answer("GET", "/metric-logs/stats", 418)).toBe(
      "GET /metric-logs/stats answered 418",
    );
    expect(answer("GET", `/metric-logs/${UNKNOWN_ID}`, 418)).toBe(
      "GET /metric-logs/{id} answered 418",
    );
  });
  // example-domain:end

  it("passes a listed status, an unknown path and a method no operation has", () => {
    expect(answer("GET", "/organizations", 200)).toBeUndefined();
    expect(answer("GET", "/nothing-here", 404)).toBeUndefined();
    expect(answer("DELETE", "/auth/login", 405)).toBeUndefined();
  });
});
