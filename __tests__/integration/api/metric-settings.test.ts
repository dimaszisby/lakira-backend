import {
  api,
  authHeader,
  createMetric,
  createTestUser,
} from "../helpers/test-utils.js";
import { models } from "@/infrastructure/db/models.js";

const today = () => new Date().toISOString().split("T")[0];
const tomorrow = () =>
  new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().split("T")[0];

describe("Metric Settings API", () => {
  let token: string;
  let metricId: string;
  let baseSettingsId: string;

  beforeEach(async () => {
    const auth = await createTestUser();
    token = auth.token;
    const { metric } = await createMetric(token);
    metricId = metric.id;

    const listRes = await api
      .get("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .query({ "filter[metricId]": metricId });

    const firstItem = listRes.body.data.items[0];
    baseSettingsId = firstItem.id;
  });

  // #320 Y44: metric wrote this row itself, with alertThresholds 80 and alerts off,
  // which the settings entity never produces. Metric-settings writes it now.
  it("gives a new metric the default settings, alerts off with no threshold", async () => {
    const res = await api
      .get(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      metricId,
      isActive: true,
      goalEnabled: false,
      goalType: null,
      goalValue: null,
      timeFrameEnabled: false,
      alertEnabled: false,
      alertThresholds: null,
      isAchieved: false,
      displayOptions: {
        showOnDashboard: true,
        priority: 1,
        chartType: "line",
        color: "#E897A3",
      },
    });
  });

  it("creates metric settings for a metric", async () => {
    const deleteRes = await api
      .delete(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token));

    expect(deleteRes.status).toBe(200);

    const res = await api
      .post("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .send({
        metricId,
        goalEnabled: true,
        goalType: "cumulative",
        goalValue: 50,
        timeFrameEnabled: true,
        startDate: today(),
        deadlineDate: tomorrow(),
        displayOptions: {
          showOnDashboard: true,
          priority: 2,
          chartType: "bar",
          color: "#123456",
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("success");
    expect(res.body.data.metricId).toBe(metricId);
  });

  it("lists settings via cursor", async () => {
    const res = await api
      .get("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .query({
        "filter[metricId]": metricId,
        includeTotal: true,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data).toHaveProperty("totalCount");
  });

  // query-values-mean-what-they-say D-02 (register row B-44): "false" meant true.
  it.each([
    ["false", 200, false],
    ["true", 200, true],
    ["yes", 400, false],
  ])(
    "lists with includeTotal=%s: answers %i, with a total %p",
    async (includeTotal, status, hasTotal) => {
      const res = await api
        .get("/api/v1/metric-settings")
        .set("Authorization", authHeader(token))
        .query({ "filter[metricId]": metricId, includeTotal });

      expect(res.status).toBe(status);
      if (status === 200) {
        expect("totalCount" in res.body.data).toBe(hasTotal);
      }
    },
  );

  it("retrieves settings by id", async () => {
    const res = await api
      .get(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token))
      .query({ metricId });

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(baseSettingsId);
  });

  it("updates metric settings", async () => {
    const res = await api
      .put(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token))
      .query({ metricId })
      .send({
        goalEnabled: true,
        goalType: "cumulative",
        goalValue: 100,
        alertEnabled: true,
        alertThresholds: 70,
      });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Metric settings updated successfully");
    expect(res.body.data.goalValue).toBe(100);
    expect(res.body.data.alertThresholds).toBe(70);
  });

  it("deletes metric settings", async () => {
    const res = await api
      .delete(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token))
      .query({ metricId });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Metric settings deleted successfully");
  });

  it("rejects duplicate metric settings for the same metric", async () => {
    const res = await api
      .post("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .send({
        metricId,
        goalEnabled: true,
        goalType: "cumulative",
        goalValue: 42,
        timeFrameEnabled: false,
        alertEnabled: false,
        displayOptions: {
          showOnDashboard: true,
          priority: 1,
          chartType: "line",
          color: "#E897A3",
        },
      });

    expect(res.status).toBe(409);
    expect(res.body.status).toBe("fail");
  });

  // #550 L43, ADR-0159.
  describe("the mark of an achieved goal", () => {
    const GOAL = {
      goalEnabled: true,
      goalType: "cumulative",
      goalValue: 100,
      timeFrameEnabled: true,
      startDate: "2026-01-01",
      deadlineDate: "2026-01-31",
    };
    const url = () => `/api/v1/metric-settings/${baseSettingsId}`;
    const put = (body: object) =>
      api.put(url()).set("Authorization", authHeader(token)).send(body);
    const achieve = () =>
      api.patch(`${url()}/achieve`).set("Authorization", authHeader(token));
    const isAchieved = async () =>
      (await api.get(url()).set("Authorization", authHeader(token))).body.data
        .isAchieved;

    it("is set on a goal that is on, and set again without harm", async () => {
      await put(GOAL).expect(200);

      expect((await achieve().expect(200)).body.data.isAchieved).toBe(true);
      expect((await achieve().expect(200)).body.data.isAchieved).toBe(true);
    });

    it("is refused while goals are off, and stores nothing", async () => {
      const res = await achieve();

      expect(res.status).toBe(400);
      expect(res.body.message).toContain("goalEnabled: true");
      expect(await isAchieved()).toBe(false);
    });

    it("stays when the same goal is saved again", async () => {
      await put(GOAL).expect(200);
      await achieve().expect(200);

      const res = await put({
        ...GOAL,
        alertEnabled: true,
        alertThresholds: 50,
        displayOptions: { priority: 4 },
      }).expect(200);

      expect(res.body.data.isAchieved).toBe(true);
      expect(await isAchieved()).toBe(true);
    });

    it.each([
      ["a new value", { goalValue: 200 }],
      [
        "the next month",
        { startDate: "2026-02-01", deadlineDate: "2026-02-28" },
      ],
      ["goals turned off", { goalEnabled: false }],
    ])("goes away with %s", async (_label, body) => {
      await put(GOAL).expect(200);
      await achieve().expect(200);

      const res = await put(body).expect(200);

      expect(res.body.data.isAchieved).toBe(false);
      expect(await isAchieved()).toBe(false);
    });
  });

  it("updates display options", async () => {
    const res = await api
      .patch(`/api/v1/metric-settings/${baseSettingsId}/display`)
      .set("Authorization", authHeader(token))
      .query({ metricId })
      .send({
        displayOptions: {
          showOnDashboard: false,
          priority: 3,
          chartType: "line",
          color: "#654321",
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      showOnDashboard: false,
      priority: 3,
      color: "#654321",
    });
  });

  // ADR-0143.
  it.each(["chartType", "color"])(
    "refuses a %s over 64 characters with 400, and changes nothing",
    async (field) => {
      const displayOptions = { [field]: "a".repeat(65) };
      const read = () =>
        api
          .get(`/api/v1/metric-settings/${baseSettingsId}`)
          .set("Authorization", authHeader(token));
      const before = (await read()).body.data;

      const answers = [
        await api
          .patch(`/api/v1/metric-settings/${baseSettingsId}/display`)
          .set("Authorization", authHeader(token))
          .send({ displayOptions }),
        await api
          .put(`/api/v1/metric-settings/${baseSettingsId}`)
          .set("Authorization", authHeader(token))
          .send({ displayOptions }),
      ];

      expect(answers.map(({ status }) => status)).toEqual([400, 400]);
      expect((await read()).body.data).toEqual(before);
    },
  );

  // ADR-0143: it was accepted, repeated in the answer, and searched nothing.
  it("refuses a search of the list with 400", async () => {
    const res = await api
      .get("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .query({ q: "focus" });

    expect(res.status).toBe(400);
  });

  // #390 Q24 (ADR-0132): a partial `displayOptions` reset the fields it left out to the
  // defaults, and `showOnDashboard` to false behind them.
  describe("a PUT with only some display options", () => {
    const stored = {
      showOnDashboard: false,
      priority: 7,
      chartType: "bar",
      color: "#123456",
    };
    const put = (body: object) =>
      api
        .put(`/api/v1/metric-settings/${baseSettingsId}`)
        .set("Authorization", authHeader(token))
        .send(body);
    const readBack = async () => {
      const res = await api
        .get(`/api/v1/metric-settings/${baseSettingsId}`)
        .set("Authorization", authHeader(token));
      expect(res.status).toBe(200);
      return res.body.data.displayOptions;
    };

    it.each([
      ["showOnDashboard", { showOnDashboard: true }],
      ["priority", { priority: 5 }],
      ["chartType", { chartType: "area" }],
      ["color", { color: "#654321" }],
      ["nothing", {}],
    ])("changes %s and keeps the rest", async (_field, sent) => {
      expect((await put({ displayOptions: stored })).status).toBe(200);

      const res = await put({ displayOptions: sent });

      expect(res.status).toBe(200);
      expect(res.body.data.displayOptions).toEqual({ ...stored, ...sent });
      expect(await readBack()).toEqual({ ...stored, ...sent });
    });

    it("keeps a metric on the dashboard when showOnDashboard is not sent", async () => {
      const shown = { ...stored, showOnDashboard: true };
      expect((await put({ displayOptions: shown })).status).toBe(200);

      expect((await put({ displayOptions: { priority: 9 } })).status).toBe(200);

      expect(await readBack()).toEqual({ ...shown, priority: 9 });
    });
  });

  // #391 Q42 (ADR-0133): the goal, the time frame and the alert are judged as the row
  // will hold them, not by the fields one request sends.
  describe("a flag and the values it governs", () => {
    const ON = {
      goalEnabled: true,
      goalType: "cumulative",
      goalValue: 100,
      timeFrameEnabled: true,
      startDate: "2026-01-01T00:00:00.000Z",
      deadlineDate: "2026-02-01T00:00:00.000Z",
      alertEnabled: true,
      alertThresholds: 70,
    };
    const OFF = {
      goalEnabled: false,
      goalType: null,
      goalValue: null,
      timeFrameEnabled: false,
      startDate: null,
      deadlineDate: null,
      alertEnabled: false,
      alertThresholds: null,
    };
    const put = (body: object) =>
      api
        .put(`/api/v1/metric-settings/${baseSettingsId}`)
        .set("Authorization", authHeader(token))
        .send(body);
    const stored = async () => {
      const res = await api
        .get(`/api/v1/metric-settings/${baseSettingsId}`)
        .set("Authorization", authHeader(token));
      expect(res.status).toBe(200);
      return Object.fromEntries(
        Object.keys(ON).map((key) => [key, res.body.data[key]]),
      );
    };

    it.each([
      [{ goalValue: 5 }, "goalValue"],
      [{ goalType: "incremental" }, "goalType"],
      [{ alertThresholds: 50 }, "alertThresholds"],
    ])(
      "refuses %j while its flag is off, and stores nothing",
      async (body, field) => {
        const res = await put({ ...body, displayOptions: { priority: 9 } });

        expect(res.status).toBe(400);
        expect(res.body.errors).toEqual([
          { field, message: expect.stringContaining("Enabled: true") },
        ]);
        expect(await stored()).toEqual(OFF);
      },
    );

    it.each([
      [{ goalValue: null }, "goalValue"],
      [{ goalType: null }, "goalType"],
      [{ alertThresholds: null }, "alertThresholds"],
    ])(
      "refuses %j while its flag is on, and keeps the row",
      async (body, field) => {
        expect((await put(ON)).status).toBe(200);

        const res = await put(body);

        expect(res.status).toBe(400);
        expect(res.body.errors).toEqual([
          { field, message: expect.stringContaining("Enabled: false") },
        ]);
        expect(await stored()).toEqual(ON);
      },
    );

    it.each([
      [{ goalValue: 5 }],
      [{ goalType: "incremental" }],
      [{ alertThresholds: 50 }],
    ])("stores %j while its flag is on", async (body) => {
      expect((await put(ON)).status).toBe(200);

      expect((await put(body)).status).toBe(200);

      expect(await stored()).toEqual({ ...ON, ...body });
    });

    it("clears every value whose flag is sent as false", async () => {
      expect((await put(ON)).status).toBe(200);

      const res = await put({
        ...ON,
        goalEnabled: false,
        timeFrameEnabled: false,
        alertEnabled: false,
      });

      expect(res.status).toBe(200);
      expect(await stored()).toEqual(OFF);
    });

    it("takes an unrelated update on a row stored with a contradiction", async () => {
      await models.MetricSettings.update(
        { goalEnabled: true, goalType: null, alertThresholds: 80 },
        { where: { id: baseSettingsId } },
      );

      const res = await put({ displayOptions: { priority: 9 } });

      expect(res.status).toBe(200);
      expect(await stored()).toEqual({
        ...OFF,
        goalEnabled: true,
        alertThresholds: 80,
      });
    });

    it("stores what a create leaves off as empty", async () => {
      await api
        .delete(`/api/v1/metric-settings/${baseSettingsId}`)
        .set("Authorization", authHeader(token));

      const res = await api
        .post("/api/v1/metric-settings")
        .set("Authorization", authHeader(token))
        .send({
          metricId,
          goalType: "cumulative",
          goalValue: 5,
          startDate: ON.startDate,
          deadlineDate: ON.deadlineDate,
        });

      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject(OFF);
    });
  });

  it("fills the display options a create does not send with the defaults", async () => {
    await api
      .delete(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token));

    const res = await api
      .post("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .send({ metricId, displayOptions: { priority: 5 } });

    expect(res.status).toBe(201);
    expect(res.body.data.displayOptions).toEqual({
      showOnDashboard: true,
      priority: 5,
      chartType: "line",
      color: "#E897A3",
    });
  });

  it("enforces authentication", async () => {
    const res = await api.post("/api/v1/metric-settings").send({
      metricId,
      goalValue: 10,
    });

    expect(res.status).toBe(401);
    expect(res.body.status).toBe("fail");
  });

  it("blocks unauthenticated settings listing", async () => {
    const res = await api.get("/api/v1/metric-settings").query({ limit: 10 });

    expect(res.status).toBe(401);
    expect(res.body.status).toBe("fail");
  });

  it("validates payload combinations", async () => {
    const res = await api
      .post("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .send({
        metricId,
        goalEnabled: true,
      });

    expect(res.status).toBe(400);
    expect(res.body.status).toBe("fail");
  });

  // A create stores the dates as sent even with the time frame off, and the model refuses
  // a deadline at or before the start: that answered 500 until the request schema checked
  // the order whenever both are sent (#371).
  it.each([
    ["before", "2024-01-02T00:00:00Z", "2024-01-01T00:00:00Z"],
    ["equal to", "2024-01-01T00:00:00Z", "2024-01-01T00:00:00Z"],
  ])(
    "refuses a deadline %s the start with the time frame off, with 400",
    async (_label, startDate, deadlineDate) => {
      await api
        .delete(`/api/v1/metric-settings/${baseSettingsId}`)
        .set("Authorization", authHeader(token));

      const res = await api
        .post("/api/v1/metric-settings")
        .set("Authorization", authHeader(token))
        .send({ metricId, timeFrameEnabled: false, startDate, deadlineDate });

      expect(res.status).toBe(400);
      expect(res.body.errors).toEqual([
        expect.objectContaining({ field: "body.deadlineDate" }),
      ]);
    },
  );

  // The dates are stored as calendar days (DATEONLY), and the model refuses a deadline on
  // or before the start's day. A later instant on the same UTC day passed every check above
  // the database and answered 500 (#371).
  const SAME_DAY = {
    timeFrameEnabled: true,
    startDate: "2024-01-01T00:00:00Z",
    deadlineDate: "2024-01-01T12:00:00Z",
  };

  it("refuses a deadline on the start's UTC day on create, with 400", async () => {
    await api
      .delete(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token));

    const res = await api
      .post("/api/v1/metric-settings")
      .set("Authorization", authHeader(token))
      .send({ metricId, ...SAME_DAY });

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: "body.deadlineDate" }),
    ]);
  });

  it("refuses a deadline on the start's UTC day on update, with 400", async () => {
    const res = await api
      .put(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token))
      .send(SAME_DAY);

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: "body.deadlineDate" }),
    ]);
  });

  it("stores each date as its UTC day, whatever the time of day", async () => {
    const res = await api
      .put(`/api/v1/metric-settings/${baseSettingsId}`)
      .set("Authorization", authHeader(token))
      .send({
        timeFrameEnabled: true,
        startDate: "2024-01-01T23:30:00Z",
        deadlineDate: "2024-01-02T00:30:00Z",
      });

    expect(res.status).toBe(200);
    expect(res.body.data.startDate).toBe("2024-01-01T00:00:00.000Z");
    expect(res.body.data.deadlineDate).toBe("2024-01-02T00:00:00.000Z");
  });

  it("returns 404 for unknown settings", async () => {
    const unknownId = "00000000-0000-4000-8000-000000000999";
    const res = await api
      .get(`/api/v1/metric-settings/${unknownId}`)
      .set("Authorization", authHeader(token))
      .query({ metricId });

    expect(res.status).toBe(404);
    expect(res.body.status).toBe("fail");
  });
});
