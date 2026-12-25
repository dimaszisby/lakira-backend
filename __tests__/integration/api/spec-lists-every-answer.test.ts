import { randomUUID } from "node:crypto";
import { jest } from "@jest/globals";
import express from "express";
import { models } from "@/infrastructure/db/models.js";
import {
  api,
  authHeader,
  buildMetricLogPayload,
  buildMetricSettingsPayload,
  createMetric,
  createMetricLog,
  createTestUser,
} from "../helpers/test-utils.js";
import request from "../../helpers/request.js";
import { createUserRow } from "../helpers/db-fixtures.js";
import {
  failOnMissingAnswers,
  missingFromSpec,
} from "../helpers/answers-in-the-spec.js";

/**
 * #436 J21 and J25: answers the spec left out, each asked for. `jest.setup.ts` holds
 * every request here to the spec, as it does in every integration test.
 */
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000099";

describe("a metric that is not the caller's", () => {
  /** The caller's token, and a colleague's metric in the same organization. */
  const setup = async () => {
    const { token, user } = await createTestUser();
    const { organizationId } = await models.Membership.findOne({
      where: { userId: user.id },
      rejectOnEmpty: true,
    });
    const colleague = await createUserRow();
    const metric = await models.Metric.create({
      id: randomUUID(),
      userId: colleague.id,
      organizationId,
      name: "A colleague's metric",
      defaultUnit: "units",
      isPublic: true,
    });
    return { token, metricId: metric.id };
  };

  it.each([
    [
      "POST /metric-logs",
      (metricId: string) =>
        api.post("/api/v1/metric-logs").send(buildMetricLogPayload(metricId)),
    ],
    [
      "GET /metric-logs/stats",
      (metricId: string) =>
        api.get("/api/v1/metric-logs/stats").query({ metricId }),
    ],
    [
      "GET /metrics/{metricId}/trends",
      (metricId: string) => api.get(`/api/v1/metrics/${metricId}/trends`),
    ],
    [
      "POST /metric-settings",
      (metricId: string) =>
        api
          .post("/api/v1/metric-settings")
          .send(buildMetricSettingsPayload(metricId)),
    ],
    [
      "POST /metric-logs/{metricId}/dummy",
      (metricId: string) =>
        api.post(`/api/v1/metric-logs/${metricId}/dummy`).send({ count: 1 }),
    ],
  ])("answers 403 on %s, or 404 when there is none", async (_name, send) => {
    const { token, metricId } = await setup();
    const auth = authHeader(token);

    expect((await send(metricId).set("Authorization", auth)).status).toBe(403);
    expect((await send(UNKNOWN_ID).set("Authorization", auth)).status).toBe(
      404,
    );
  });
});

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
    jest.spyOn(Math, "random").mockReturnValue(0);

    const res = await api
      .post(`/api/v1/metric-logs/${metric.id}/dummy`)
      .set("Authorization", authHeader(token))
      .send({ count: 1 });

    expect(res.status).toBe(409);
  });
});

describe("a GET sent the ETag of its last answer", () => {
  it.each(["/metrics", "/auth/profile", "/admin/_ping"])(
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
    expect(answer("GET", "/metrics?limit=1", 418)).toBe(
      "GET /metrics answered 418",
    );
  });

  it("reads the route the router would, not a parameter that also fits", () => {
    expect(answer("GET", "/metric-logs/stats", 418)).toBe(
      "GET /metric-logs/stats answered 418",
    );
    expect(answer("GET", `/metric-logs/${UNKNOWN_ID}`, 418)).toBe(
      "GET /metric-logs/{id} answered 418",
    );
  });

  it("passes a listed status, an unknown path and a method no operation has", () => {
    expect(answer("GET", "/metrics", 200)).toBeUndefined();
    expect(answer("GET", "/nothing-here", 404)).toBeUndefined();
    expect(answer("DELETE", "/auth/login", 405)).toBeUndefined();
  });
});
