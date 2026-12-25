import { randomUUID } from "node:crypto";
import { models } from "@/infrastructure/db/models.js";
import {
  api,
  authHeader,
  buildMetricLogPayload,
  buildMetricSettingsPayload,
  createTestUser,
} from "../helpers/test-utils.js";
import { createUserRow } from "../helpers/db-fixtures.js";

/**
 * ADR-0140 (#437 J49): a metric that is not the caller's is not found, whoever's it is. Five of
 * these routes answered 403 for a colleague's, which said that the id exists.
 */
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000099";

type Send = (metricId: string) => ReturnType<typeof api.get>;
const ROUTES: [string, Send][] = [
  [
    "POST /metric-logs",
    (id) => api.post("/api/v1/metric-logs").send(buildMetricLogPayload(id)),
  ],
  [
    "GET /metric-logs/stats",
    (id) => api.get("/api/v1/metric-logs/stats").query({ metricId: id }),
  ],
  [
    "GET /metrics/{metricId}/trends",
    (id) => api.get(`/api/v1/metrics/${id}/trends`),
  ],
  [
    "POST /metric-settings",
    (id) =>
      api.post("/api/v1/metric-settings").send(buildMetricSettingsPayload(id)),
  ],
  [
    "POST /metric-logs/{metricId}/dummy",
    (id) => api.post(`/api/v1/metric-logs/${id}/dummy`).send({ count: 1 }),
  ],
  ["GET /metrics/{id}", (id) => api.get(`/api/v1/metrics/${id}`)],
  [
    "PUT /metrics/{id}",
    (id) => api.put(`/api/v1/metrics/${id}`).send({ name: "Taken over" }),
  ],
  ["DELETE /metrics/{id}", (id) => api.delete(`/api/v1/metrics/${id}`)],
];

describe("a colleague's metric", () => {
  it.each(ROUTES)(
    "is not found on %s, in the words of an unknown one, and is left as it was",
    async (_name, send) => {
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
      const as = (id: string) =>
        send(id).set("Authorization", authHeader(token));

      const colleagues = await as(metric.id);
      const unknown = await as(UNKNOWN_ID);

      expect(colleagues.status).toBe(404);
      expect(colleagues.body).toEqual({
        status: "fail",
        message: "Metric not found",
      });
      expect(unknown.status).toBe(404);
      expect(unknown.body).toEqual(colleagues.body);

      const where = { metricId: metric.id };
      expect(await models.MetricLog.count({ where })).toBe(0);
      expect(await models.MetricSettings.count({ where })).toBe(0);
      expect((await models.Metric.findByPk(metric.id))?.name).toBe(
        "A colleague's metric",
      );
    },
  );
});
