import { describe, expect, it } from "@jest/globals";
import {
  listMetricSettingsViaCursorSchema,
  updateDisplayOptionsSchema,
  settingsBody,
  settingsBodyPartial,
} from "@/features/metric-settings/infrastructure/http/schema.zod.js";

const uuid = "0b57a95f-6c2b-4af2-87a8-47b594edc1d7";
const cursor = Buffer.from(
  JSON.stringify({
    sort: "-updatedAt",
    id: uuid,
    updatedAt: "2026-12-10T08:00:00.000Z",
  }),
).toString("base64url");

const baseSettings = {
  metricId: uuid,
  goalEnabled: false,
  goalType: "cumulative" as const,
  goalValue: 10,
  timeFrameEnabled: false,
  startDate: null,
  deadlineDate: null,
  alertEnabled: false,
  alertThresholds: 80,
  displayOptions: {
    showOnDashboard: true,
    priority: 1,
    chartType: "line",
    color: "#E897A3",
  },
};

describe("metric-settings schemas", () => {
  it("accepts a valid create payload and applies defaults", () => {
    const parsed = settingsBody.parse({
      ...baseSettings,
      goalEnabled: false,
      timeFrameEnabled: false,
    });

    expect(parsed.metricId).toBe(uuid);
    expect(parsed.displayOptions.showOnDashboard).toBe(true);
    expect(parsed.goalEnabled).toBe(false);
  });

  it("rejects enabling goal without type/value", () => {
    const result = settingsBody.safeParse({
      ...baseSettings,
      goalEnabled: true,
      goalType: null,
      goalValue: null,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: "invalid_union",
            path: [],
          }),
        ]),
      );
    }
  });

  it("rejects enabling time frame without both dates", () => {
    const result = settingsBody.safeParse({
      ...baseSettings,
      timeFrameEnabled: true,
      startDate: null,
      deadlineDate: null,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = result.error.issues.map((issue) => issue.path.join("."));
      expect(fields).toEqual(
        expect.arrayContaining(["startDate", "deadlineDate"]),
      );
    }
  });

  it("rejects deadlines occurring before the start date", () => {
    const result = settingsBody.safeParse({
      ...baseSettings,
      timeFrameEnabled: true,
      startDate: "2025-01-10",
      deadlineDate: "2025-01-05",
    });
    expect(result.error?.issues.map((i) => i.path.join("."))).toEqual([
      "deadlineDate",
    ]);
  });

  // zod 4 applies a default inside .optional(): an update that left the options out reset
  // them to the defaults (zod-4-migration D-05).
  it("leaves displayOptions out of an update that does not send them", () => {
    const parsed = settingsBodyPartial.parse({ alertEnabled: true });
    expect(parsed).toEqual({ alertEnabled: true });
  });

  it("refuses an empty update, with no default to fill it", () => {
    expect(settingsBodyPartial.safeParse({}).success).toBe(false);
  });

  // #390 Q24 (ADR-0132): each unsent field came back as its default, and the update reset it.
  it.each([
    { showOnDashboard: false },
    { priority: 5 },
    { chartType: "bar" },
    { color: "#123456" },
    {},
  ])("adds nothing to the displayOptions an update sends: %j", (sent) => {
    const parsed = settingsBodyPartial.parse({ displayOptions: sent });
    expect(parsed).toEqual({ displayOptions: sent });
  });

  it("keeps the rules of displayOptions on an update", () => {
    for (const displayOptions of [
      { priority: 0 },
      { priority: 1001 },
      { priority: 1.5 },
      { priority: null },
      { showOnDashboard: "true" },
      { chartType: "a\u0000b" },
      { color: "\uD800" },
    ]) {
      expect(settingsBodyPartial.safeParse({ displayOptions }).success).toBe(
        false,
      );
    }
  });

  // ADR-0143. Counted in code points, as the entity and the database count them.
  describe.each(["chartType", "color"])("the length of %s", (field) => {
    const accepts = (text: string) => ({
      create: settingsBody.safeParse({
        ...baseSettings,
        displayOptions: { [field]: text },
      }).success,
      update: settingsBodyPartial.safeParse({
        displayOptions: { [field]: text },
      }).success,
      patch: updateDisplayOptionsSchema.safeParse({
        params: { id: uuid },
        body: { displayOptions: { [field]: text } },
      }).success,
    });

    it.each([
      ["64 letters", "a".repeat(64), true],
      ["65 letters", "a".repeat(65), false],
      ["64 letters and a space", `${"a".repeat(64)} `, false],
      ["64 emoji", "\u{1F3A8}".repeat(64), true],
      ["65 emoji", "\u{1F3A8}".repeat(65), false],
    ])("takes %s on every route that sets it: %#", (_name, text, ok) => {
      expect(accepts(text)).toEqual({ create: ok, update: ok, patch: ok });
    });

    it("names the field it refuses", () => {
      const result = updateDisplayOptionsSchema.safeParse({
        params: { id: uuid },
        body: { displayOptions: { [field]: "a".repeat(65) } },
      });
      expect(result.error?.issues).toEqual([
        expect.objectContaining({
          path: ["body", "displayOptions", field],
          message: "A display option must be at most 64 characters",
        }),
      ]);
    });
  });

  it("fills the displayOptions a create leaves out", () => {
    const parsed = settingsBody.parse({
      ...baseSettings,
      displayOptions: { priority: 5 },
    });
    expect(parsed.displayOptions).toEqual({
      showOnDashboard: true,
      priority: 5,
      chartType: "line",
      color: "#E897A3",
    });
  });

  it("requires goal fields when enabling via partial update", () => {
    const result = settingsBodyPartial.safeParse({
      goalEnabled: true,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: "invalid_union",
            path: [],
          }),
        ]),
      );
    }
  });

  it("transforms list query filters from bracket params", () => {
    const parsed = listMetricSettingsViaCursorSchema.shape.query.parse({
      limit: "50",
      sort: "-updatedAt",
      after: cursor,
      includeTotal: "true",
      "filter[metricId]": uuid,
      "filter[isActive]": "true",
    });

    expect(parsed.limit).toBe(50);
    expect(parsed.sort).toBe("-updatedAt");
    expect(parsed.filter).toEqual({ metricId: uuid, isActive: true });
    expect(parsed.after).toBe(cursor);
  });

  // ADR-0143: the list searched nothing, and answered as if it had.
  it("refuses a search, which the list does not do", () => {
    const result = listMetricSettingsViaCursorSchema.shape.query.safeParse({
      q: "focus",
    });
    expect(result.error?.issues[0]).toMatchObject({
      code: "unrecognized_keys",
      keys: ["q"],
    });
  });

  // #317 Q20 (ADR-0112): a cursor the list did not write is a 400, not a 500
  // once its id reaches the SQL.
  it.each([
    "cursor",
    Buffer.from('{"sort":"-updatedAt","id":"x"}').toString("base64url"),
  ])("refuses a cursor the list did not write: %s", (after) => {
    const result = listMetricSettingsViaCursorSchema.shape.query.safeParse({
      sort: "-updatedAt",
      after,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ["after"],
      message: "Invalid cursor",
    });
  });

  it("passes a blank cursor on as none", () => {
    const parsed = listMetricSettingsViaCursorSchema.shape.query.parse({
      after: "  ",
    });
    expect(parsed.after).toBeUndefined();
  });

  it("validates displayOptions payload for updateDisplayOptionsSchema", () => {
    const ok = updateDisplayOptionsSchema.shape.body.parse({
      displayOptions: {
        showOnDashboard: false,
        priority: 3,
        chartType: "bar",
        color: "#123456",
      },
    });
    expect(ok.displayOptions.priority).toBe(3);

    const result = updateDisplayOptionsSchema.shape.body.safeParse({
      displayOptions: "invalid",
    });
    expect(result.success).toBe(false);
  });

  // Kit query-values-mean-what-they-say, D-02 (register row B-44). z.coerce.boolean is
  // Boolean(value), so "false" and "0" meant true and a client that asked for no total
  // paid for the count. Now as strict as the other three lists.
  describe("includeTotal", () => {
    const includeTotal = (value?: string) =>
      listMetricSettingsViaCursorSchema.shape.query.safeParse(
        value === undefined ? {} : { includeTotal: value },
      );

    it.each([
      ["false", false],
      ["FALSE", false],
      [" false ", false],
      ["true", true],
      ["True", true],
    ])("reads %p as %p", (value, expected) => {
      const parsed = includeTotal(value);
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data.includeTotal).toBe(expected);
    });

    it("is false when it is not sent", () => {
      const parsed = includeTotal();
      expect(parsed.success && parsed.data.includeTotal).toBe(false);
    });

    it.each(["0", "1", "yes", ""])("refuses %p", (value) => {
      expect(includeTotal(value).success).toBe(false);
    });
  });
});
