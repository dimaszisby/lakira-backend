import { randomUUID } from "node:crypto";
import { models } from "@/infrastructure/db/models.js";
import {
  api,
  authHeader,
  buildMetricLogPayload,
  buildMetricPayload,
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

/**
 * ADR-0160 (#550 L50): a metric's original is one of the caller's own, in the organization they
 * work in. A public one of anybody passed, which linked organizations and told who asked that
 * the id exists.
 */
describe("the original of a metric", () => {
  const setUp = async () => {
    const { token, user } = await createTestUser();
    const { organizationId } = await models.Membership.findOne({
      where: { userId: user.id },
      rejectOnEmpty: true,
    });
    const addMetric = (
      values: Partial<{
        userId: string;
        organizationId: string;
        originalMetricId: string;
      }> = {},
    ) =>
      models.Metric.create({
        id: randomUUID(),
        userId: user.id,
        organizationId,
        name: `Metric ${randomUUID()}`,
        defaultUnit: "units",
        isPublic: true,
        ...values,
      });
    const addOrganization = async () => {
      const id = randomUUID();
      await models.Organization.create({ id, name: "Another", slug: id });
      return id;
    };
    const create = (originalMetricId: string) =>
      api
        .post("/api/v1/metrics")
        .set("Authorization", authHeader(token))
        .send(buildMetricPayload({ originalMetricId }));
    const update = (id: string, body: object) =>
      api
        .put(`/api/v1/metrics/${id}`)
        .set("Authorization", authHeader(token))
        .send(body);
    return { user, addMetric, addOrganization, create, update };
  };
  type Setup = Awaited<ReturnType<typeof setUp>>;

  const NOT_THEIRS: [string, (s: Setup) => Promise<string>][] = [
    [
      "a colleague's public one",
      async ({ addMetric }) =>
        (await addMetric({ userId: (await createUserRow()).id })).id,
    ],
    [
      "a stranger's public one",
      async ({ addMetric, addOrganization }) =>
        (
          await addMetric({
            userId: (await createUserRow()).id,
            organizationId: await addOrganization(),
          })
        ).id,
    ],
    [
      "their own in another organization",
      async ({ addMetric, addOrganization }) =>
        (await addMetric({ organizationId: await addOrganization() })).id,
    ],
    ["an unknown one", async () => UNKNOWN_ID],
  ];

  it.each(NOT_THEIRS)("is not found when it is %s", async (_name, original) => {
    const setup = await setUp();
    const originalMetricId = await original(setup);
    const metric = await setup.addMetric();
    const before = await models.Metric.count();

    for (const res of [
      await setup.create(originalMetricId),
      await setup.update(metric.id, { originalMetricId }),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        status: "fail",
        message: "Original metric not found",
      });
    }

    expect(await models.Metric.count()).toBe(before);
    await metric.reload();
    expect(metric.originalMetricId).toBeNull();
  });

  it("may be their own, on a create and on an update", async () => {
    const { addMetric, create, update } = await setUp();
    const original = await addMetric();
    const metric = await addMetric();

    const created = await create(original.id);
    const updated = await update(metric.id, { originalMetricId: original.id });

    expect(created.status).toBe(201);
    expect(created.body.data.originalMetricId).toBe(original.id);
    expect(updated.status).toBe(200);
    expect(updated.body.data.originalMetricId).toBe(original.id);
  });

  // The frontend's form sends every field back, this one included.
  it.each([
    ["was deleted", (s: Setup) => s.addMetric()],
    [
      "is somebody else's, from before the rule",
      async (s: Setup) => s.addMetric({ userId: (await createUserRow()).id }),
    ],
  ])("may be sent back unchanged when it %s", async (reason, addOriginal) => {
    const setup = await setUp();
    const original = await addOriginal(setup);
    const metric = await setup.addMetric({ originalMetricId: original.id });
    if (reason === "was deleted") await original.destroy();

    const res = await setup.update(metric.id, {
      name: "Renamed",
      originalMetricId: original.id.toUpperCase(),
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      name: "Renamed",
      originalMetricId: original.id,
    });
  });
});
