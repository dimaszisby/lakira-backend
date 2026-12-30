import { jest } from "@jest/globals";
import { models } from "@/infrastructure/db/models.js";
import {
  api,
  authHeader,
  createCategory,
  createMetric,
  createMetricLog,
  createTestUser,
} from "../helpers/test-utils.js";

const UNKNOWN_METRIC_ID = "00000000-0000-4000-8000-000000000088";

describe("Metric API", () => {
  let token: string;
  let categoryId: string;

  beforeEach(async () => {
    const auth = await createTestUser();
    token = auth.token;
    const { category } = await createCategory(token);
    categoryId = category.id;
  });

  it("creates a metric with required fields", async () => {
    const res = await api
      .post("/api/v1/metrics")
      .set("Authorization", authHeader(token))
      .send({
        name: "Weight",
        defaultUnit: "kg",
        isPublic: true,
        categoryId,
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("success");
    expect(res.body.data).toMatchObject({
      name: "Weight",
      defaultUnit: "kg",
      isPublic: true,
      categoryId,
    });
  });

  it("lists metrics via cursor", async () => {
    await createMetric(token, { name: "Bench Press", categoryId });
    await createMetric(token, { name: "Deadlift", categoryId });

    const res = await api
      .get("/api/v1/metrics")
      .set("Authorization", authHeader(token))
      .query({
        limit: 5,
        includeTotal: true,
        "filter[name]": "Bench",
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("success");
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].name).toContain("Bench");
    expect(res.body.data.totalCount).toBe(1);
  });

  // #374 Z23 (ADR-0118): Number() read these as 16, 10 and 5, and the list
  // answered 200 to what the spec's `type: integer` refuses.
  it.each(["0x10", "1e1", " 5 "])(
    "refuses a limit of %j as not an integer",
    async (limit) => {
      const res = await api
        .get("/api/v1/metrics")
        .set("Authorization", authHeader(token))
        .query({ limit });

      expect(res.status).toBe(400);
      expect(res.body.errors).toEqual([
        expect.objectContaining({
          field: "query.limit",
          message: "Must be a whole number written in digits",
        }),
      ]);
    },
  );

  it("fetches metric details with related data", async () => {
    const { metric } = await createMetric(token, { categoryId });
    await createMetricLog(token, metric.id, { logValue: 42 });
    await createMetricLog(token, metric.id, { logValue: 21 });

    const res = await api
      .get(`/api/v1/metrics/${metric.id}`)
      .set("Authorization", authHeader(token))
      .query({ include: "full", logsLimit: 1 });

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty("settings");
    expect(res.body.data).toHaveProperty("category");
    expect(res.body.data.logs).toHaveLength(1);
  });

  // #491: the category inside a metric said 0 whatever it held, while its own route counted.
  it.each(["category", "full"])(
    "gives a category the same count inside a metric as on its own (include=%s)",
    async (include) => {
      const { category: other } = await createCategory(token);
      const { metric } = await createMetric(token, { categoryId });
      await createMetric(token, { categoryId });
      await createMetric(token, { categoryId: other.id });
      const { metric: deleted } = await createMetric(token, { categoryId });
      await api
        .delete(`/api/v1/metrics/${deleted.id}`)
        .set("Authorization", authHeader(token));

      const category = await api
        .get(`/api/v1/metric-categories/${categoryId}`)
        .set("Authorization", authHeader(token));
      const detail = await api
        .get(`/api/v1/metrics/${metric.id}`)
        .set("Authorization", authHeader(token))
        .query({ include });

      expect(category.body.data.metricCount).toBe(2);
      expect(detail.body.data.category).toEqual(category.body.data);
    },
  );

  it("updates a metric", async () => {
    const { metric } = await createMetric(token, { name: "Tempo Squat" });
    const res = await api
      .put(`/api/v1/metrics/${metric.id}`)
      .set("Authorization", authHeader(token))
      .send({ name: "Paused Squat", description: "Controlled eccentric" });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Metric updated successfully");
    expect(res.body.data.name).toBe("Paused Squat");
    expect(res.body.data.description).toBe("Controlled eccentric");
  });

  it("deletes a metric", async () => {
    const { metric } = await createMetric(token);
    const res = await api
      .delete(`/api/v1/metrics/${metric.id}`)
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Metric deleted successfully");
  });

  it("rejects metrics that reference unknown categories", async () => {
    const res = await api
      .post("/api/v1/metrics")
      .set("Authorization", authHeader(token))
      .send({
        name: "Bad Category",
        defaultUnit: "cm",
        isPublic: false,
        categoryId: "00000000-0000-4000-8000-000000000999",
      });

    expect(res.status).toBe(404);
    expect(res.body.status).toBe("fail");
  });

  it("blocks unauthenticated metric creation", async () => {
    const res = await api.post("/api/v1/metrics").send({
      name: "Unauthorized",
      defaultUnit: "kg",
      isPublic: false,
    });

    expect(res.status).toBe(401);
    expect(res.body.status).toBe("fail");
  });

  it("blocks unauthenticated metric listing", async () => {
    const res = await api.get("/api/v1/metrics").query({ limit: 5 });

    expect(res.status).toBe(401);
    expect(res.body.status).toBe("fail");
  });

  it("rejects metric creation without a name", async () => {
    const res = await api
      .post("/api/v1/metrics")
      .set("Authorization", authHeader(token))
      .send({ defaultUnit: "kg", isPublic: false, categoryId });

    expect(res.status).toBe(400);
    expect(res.body.status).toBe("fail");
  });

  it("returns 404 for an unknown metric", async () => {
    const res = await api
      .get(`/api/v1/metrics/${UNKNOWN_METRIC_ID}`)
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(404);
    expect(res.body.status).toBe("fail");
  });

  it("searches metrics by query string", async () => {
    await createMetric(token, { name: "Front Squat" });
    await createMetric(token, { name: "Back Squat" });

    const res = await api
      .get("/api/v1/metrics")
      .set("Authorization", authHeader(token))
      .query({ q: "Front" });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].name).toBe("Front Squat");
  });

  // #550 L47: each of these is a wildcard, or the escape, in the pattern the search becomes.
  it.each(["%", "_", "\\"])(
    "finds a name by the character %j, and no name without it",
    async (character) => {
      const name = `Half ${character} done`;
      await createMetric(token, { name });
      await createMetric(token, { name: "Half and done" });

      for (const query of [{ q: character }, { "filter[name]": character }]) {
        const res = await api
          .get("/api/v1/metrics")
          .set("Authorization", authHeader(token))
          .query(query);

        expect(res.status).toBe(200);
        expect(
          res.body.data.items.map((item: { name: string }) => item.name),
        ).toEqual([name]);
      }
    },
  );

  it("returns trends for a metric", async () => {
    const { metric } = await createMetric(token, { categoryId });
    await createMetricLog(token, metric.id, { logValue: 55 });

    const res = await api
      .get(`/api/v1/metrics/${metric.id}/trends`)
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("success");
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data[0]).toHaveProperty("value");
  });

  // #424 K43: the handler read the raw id; it takes the validated one now.
  it("refuses a trends id that is not a UUID", async () => {
    const res = await api
      .get("/api/v1/metrics/not-an-id/trends")
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      { field: "metricId", message: "Invalid uuid" },
    ]);
  });

  it("answers 404 for a metric that does not exist, its trends included", async () => {
    for (const path of [UNKNOWN_METRIC_ID, `${UNKNOWN_METRIC_ID}/trends`]) {
      const res = await api
        .get(`/api/v1/metrics/${path}`)
        .set("Authorization", authHeader(token));

      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Metric not found");
    }
  });

  // #424 K42: a dummy metric had no settings row, which every real metric is created with,
  // so it was missing from the dashboard and from every other query that joins the two.
  describe("POST /metrics/dummy", () => {
    const generate = (count: number) =>
      api
        .post("/api/v1/metrics/dummy")
        .set("Authorization", authHeader(token))
        .send({ count });
    const settingsOf = async (metricIds: string[]) =>
      (
        await models.MetricSettings.findAll({ where: { metricId: metricIds } })
      ).map((row) => {
        const { id, metricId, createdAt, updatedAt, ...defaults } = row.get({
          plain: true,
        });
        return defaults;
      });

    afterEach(() => jest.restoreAllMocks());

    it("gives each metric the settings a created one gets", async () => {
      const { metric: created } = await createMetric(token, { categoryId });

      const res = await generate(3);

      expect(res.status).toBe(201);
      const ids = res.body.data.map((metric: { id: string }) => metric.id);
      const [expected] = await settingsOf([created.id]);
      expect(await settingsOf(ids)).toEqual([expected, expected, expected]);
    });

    it("shows them on the dashboard", async () => {
      const { body } = await generate(3);

      const res = await api
        .get("/api/v1/analytics/dashboard")
        .set("Authorization", authHeader(token));

      expect(res.status).toBe(200);
      expect(
        res.body.data.items
          .map((item: { metricId: string }) => item.metricId)
          .sort(),
      ).toEqual(body.data.map((metric: { id: string }) => metric.id).sort());
    });

    it("leaves no metric and no settings when the settings fail", async () => {
      const before = [
        await models.Metric.count(),
        await models.MetricSettings.count(),
      ];
      const insert = jest
        .spyOn(models.MetricSettings, "bulkCreate")
        .mockRejectedValueOnce(new Error("no room"));

      expect((await generate(5)).status).toBe(500);

      expect(insert).toHaveBeenCalledTimes(1);
      expect([
        await models.Metric.count(),
        await models.MetricSettings.count(),
      ]).toEqual(before);
    });
  });
});
