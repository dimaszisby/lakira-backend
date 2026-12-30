import {
  api,
  authHeader,
  // example-domain:start
  createMetric,
  createMetricLog,
  // example-domain:end
  createTestUser,
} from "../helpers/test-utils.js";

const ID = "00000000-0000-4000-8000-000000000000";
const decodeOrgId = (token: string): string =>
  JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString())
    .organizationId;
const cursor = (value: Record<string, unknown>) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * #421 (ADR-0137): Postgres has no year 0. A request date or a page cursor that held one passed
 * the request schemas and answered 500.
 */
describe("dates in requests", () => {
  let token: string;
  // example-domain:start
  let metricId: string;
  let settingsId: string;
  // example-domain:end

  beforeEach(async () => {
    token = (await createTestUser()).token;
    // example-domain:start
    metricId = (await createMetric(token)).metric.id;
    const list = await api
      .get("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .query({ "filter[metricId]": metricId });
    settingsId = list.body.data.items[0].id;
    // example-domain:end
  });

  const get = (path: string, query: Record<string, string>) =>
    api
      .get(`/api/v1${path}`)
      .query(query)
      .set("Authorization", authHeader(token));

  // example-domain:start
  const putDates = (startDate: unknown, deadlineDate: unknown) =>
    api
      .put(`/api/v1/metric-settings/${settingsId}`)
      .set("Authorization", authHeader(token))
      .send({ timeFrameEnabled: true, startDate, deadlineDate });

  const fields = (res: { body: { errors?: Array<{ field: string }> } }) =>
    res.body.errors?.map((e) => e.field);
  // example-domain:end

  // example-domain:start
  it.each([
    "0000-06-01T00:00:00Z",
    // Year 1 as written, and year 0 in UTC; then 9999, and 10000.
    "0001-01-01T00:00:00+14:00",
    "9999-12-31T23:59:59-12:00",
  ])("refuses a log at %s, on create and on update", async (loggedAt) => {
    const create = await api
      .post("/api/v1/metric-logs")
      .set("Authorization", authHeader(token))
      .send({ metricId, type: "manual", logValue: 1, loggedAt });
    expect([create.status, fields(create)]).toEqual([400, ["body.loggedAt"]]);

    const { log } = await createMetricLog(token, metricId);
    const update = await api
      .put(`/api/v1/metric-logs/${log.id}`)
      .set("Authorization", authHeader(token))
      .send({ loggedAt });
    expect([update.status, fields(update)]).toEqual([400, ["body.loggedAt"]]);
  });

  it.each(["0001-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z"])(
    "stores a log at %s, and reads and pages past it",
    async (loggedAt) => {
      const { log } = await createMetricLog(token, metricId, { loggedAt });
      await createMetricLog(token, metricId);
      expect(log.loggedAt).toBe(loggedAt);

      const read = await get(`/metric-logs/${log.id}`, { metricId });
      expect(read.body.data.loggedAt).toBe(loggedAt);

      for (const sort of ["loggedAt", "-loggedAt"]) {
        const first = await get("/metric-logs", { limit: "1", sort });
        const second = await get("/metric-logs", {
          limit: "1",
          sort,
          after: first.body.data.nextCursor,
        });
        expect([first.status, second.status]).toEqual([200, 200]);
        expect(second.body.data.items[0].id).not.toBe(
          first.body.data.items[0].id,
        );
      }
    },
  );

  it("refuses year 0 in either bound of the log statistics", async () => {
    const start = await get("/metric-logs/stats", {
      metricId,
      startDate: "0000-01-01T00:00:00Z",
      endDate: "2026-01-01T00:00:00Z",
    });
    expect([start.status, fields(start)]).toEqual([400, ["query.startDate"]]);
    const end = await get("/metric-logs/stats", {
      metricId,
      endDate: "0000-01-01T00:00:00Z",
    });
    expect([end.status, fields(end)]).toEqual([400, ["query.endDate"]]);
  });

  it("answers the log statistics over the whole range", async () => {
    await createMetricLog(token, metricId, { logValue: 7 });
    const res = await get("/metric-logs/stats", {
      metricId,
      startDate: "0001-01-01T00:00:00Z",
      endDate: "9999-12-31T23:59:59.999Z",
    });
    expect(res.status).toBe(200);
    expect(res.body.data.average).toBe(7);
  });

  it("refuses year 0 on both analytics routes", async () => {
    for (const path of [
      "/analytics/dashboard",
      `/analytics/metrics/${metricId}`,
    ]) {
      const res = await get(path, {
        start: "0000-01-01T00:00:00Z",
        end: "0000-01-02T00:00:00Z",
      });
      expect([path, res.status, fields(res)]).toEqual([
        path,
        400,
        ["query.start", "query.end"],
      ]);
    }
  });

  // The query turns the range into local time, which is year 0 or 10000 at an end of the range.
  it.each([
    "UTC",
    "Asia/Jakarta",
    "America/New_York",
    "Pacific/Kiritimati",
    "Pacific/Pago_Pago",
  ])(
    "answers both analytics routes at each end of the range in %s",
    async (tz) => {
      const ranges = [
        {
          at: "0001-01-01T00:00:00.000Z",
          start: "0001-01-01T00:00:00Z",
          end: "0001-01-03T00:00:00Z",
        },
        {
          at: "9999-12-31T23:59:59.000Z",
          start: "9999-12-29T00:00:00Z",
          end: "9999-12-31T23:59:59.999Z",
        },
      ];
      for (const { at, start, end } of ranges) {
        await createMetricLog(token, metricId, { loggedAt: at, logValue: 3 });
        for (const bucket of ["1h", "1d", "1w", "1m", "1y"]) {
          for (const path of [
            "/analytics/dashboard",
            `/analytics/metrics/${metricId}`,
          ]) {
            const res = await get(path, { start, end, bucket, tz });
            expect([path, bucket, start, res.status]).toEqual([
              path,
              bucket,
              start,
              200,
            ]);
            const series =
              res.body.data.series ?? res.body.data.items[0].series;
            expect(
              series.filter((p: { value: number | null }) => p.value === 3),
            ).toHaveLength(1);
          }
        }
      }
    },
  );

  it.each([
    ["0000-01-01", "0000-02-01"],
    ["+012345-01-01T00:00:00Z", "+012345-02-01T00:00:00Z"],
    [5, 1_000_000_000],
    ["Jan 5 2020", "Jan 6 2020"],
    ["2025-02-30", "2025-02-31"],
  ])("refuses the settings dates %j and %j", async (start, deadline) => {
    const res = await putDates(start, deadline);
    expect(res.status).toBe(400);
    expect(fields(res)).toEqual(["body.startDate", "body.deadlineDate"]);
  });

  it.each([
    ["2025-01-31", "2025-02-28"],
    ["2025-01-31T00:00:00Z", "2025-02-28T00:00:00Z"],
    ["0001-01-01", "9999-12-31"],
  ])("stores the settings dates %s and %s", async (start, deadline) => {
    const res = await putDates(start, deadline);
    expect(res.status).toBe(200);
    expect([res.body.data.startDate, res.body.data.deadlineDate]).toEqual([
      `${start.slice(0, 10)}T00:00:00.000Z`,
      `${deadline.slice(0, 10)}T00:00:00.000Z`,
    ]);
  });
  // example-domain:end

  it("refuses a made-up cursor on both organization lists", async () => {
    const made = [
      // As the lists wrote it before, and as they write it now.
      { j: "0000-01-01T00:00:00.000Z", i: ID },
      { j: "Jan 5 2020", i: ID },
      { sort: "joinedAt", id: ID, joinedAt: "0000-01-01T00:00:00.000Z" },
      { sort: "joinedAt", id: ID, joinedAt: "Jan 5 2020" },
    ];
    for (const path of [
      "/organizations",
      `/organizations/${decodeOrgId(token)}/members`,
    ]) {
      for (const value of made) {
        const res = await get(path, { after: cursor(value) });
        expect([path, value, res.status, res.body.errors]).toEqual([
          path,
          value,
          400,
          [{ field: "after", message: "Invalid cursor" }],
        ]);
      }
    }
  });
});
