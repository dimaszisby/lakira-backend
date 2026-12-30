import { z } from "zod";
import { zDateOptional, zISODateTime } from "@/constants/zod/zod-rules.js";
import { ZodMessages } from "@/constants/zod/zod-messages.js";
// example-domain:start
import {
  getDashboardVizSchema,
  getVisualizationSchema,
} from "@/features/public/analytics/infrastructure/http/schema.zod.js";
import {
  settingsBody,
  settingsBodyPartial,
} from "@/features/public/metric-settings/infrastructure/http/schema.zod.js";
// example-domain:end
import { isStorableDate } from "@/shared/utils/storable-date.js";
// example-domain:start
import { formatZodIssues } from "@/shared/utils/zod-error-formatter.js";
// example-domain:end
import { zod3Messages } from "@/shared/utils/zod3-messages.js";

/**
 * #421 (ADR-0137): Postgres has no year 0, and a date outside years 1 to 9999 is written in a
 * form it refuses, so one that passed the request schema answered 500. The year is judged in
 * UTC, as it is stored: an offset can move a date into year 0 or 10000.
 */
const EDGES = ["0001-01-01T00:00:00Z", "9999-12-31T23:59:59.999Z"];

const OUT_OF_RANGE = [
  "0000-06-01T00:00:00Z",
  "0000-12-31T23:59:59.999Z",
  "0001-01-01T00:00:00+14:00",
  "9999-12-31T23:59:59-12:00",
];

const issuesOf = (schema: z.ZodTypeAny, value: unknown) => {
  const result = z
    .object({ date: schema })
    .safeParse({ date: value }, { error: zod3Messages });
  return result.success ? [] : result.error.issues.map((i) => i.message);
};

describe("isStorableDate", () => {
  it.each(EDGES)("holds for %s", (value) => {
    expect(isStorableDate(new Date(value))).toBe(true);
  });

  it.each([...OUT_OF_RANGE, "+012345-01-01T00:00:00Z", "not a date"])(
    "does not hold for %s",
    (value) => {
      expect(isStorableDate(new Date(value))).toBe(false);
    },
  );
});

describe("zISODateTime", () => {
  it.each([...EDGES, "2025-01-01T07:00:00+07:00"])("takes %s", (value) => {
    expect(issuesOf(zISODateTime, value)).toEqual([]);
  });

  it.each(OUT_OF_RANGE)("refuses %s, naming the range", (value) => {
    expect(issuesOf(zISODateTime, value)).toEqual([
      ZodMessages.common.dateOutOfRange,
    ]);
  });

  it.each(["2025-02-30T00:00:00Z", "2025-01-01", "yesterday", 5])(
    "refuses %j for its form, once",
    (value) => {
      const issues = issuesOf(zISODateTime, value);
      expect(issues).toHaveLength(1);
      expect(issues).not.toContain(ZodMessages.common.dateOutOfRange);
    },
  );
});

describe("zDateOptional", () => {
  it.each([
    ["2025-01-31", "2025-01-31T00:00:00.000Z"],
    ["2025-01-31T00:00:00Z", "2025-01-31T00:00:00.000Z"],
    ["2025-01-31T03:00:00+07:00", "2025-01-30T20:00:00.000Z"],
    ["0001-01-01", "0001-01-01T00:00:00.000Z"],
    ["9999-12-31", "9999-12-31T00:00:00.000Z"],
  ])("reads %s", (value, expected) => {
    expect(zDateOptional.parse(value)?.toISOString()).toBe(expected);
  });

  it.each([undefined, "", "  "])("reads %j as no date", (value) => {
    expect(zDateOptional.parse(value)).toBeUndefined();
  });

  it.each([...OUT_OF_RANGE, "0000-01-01"])(
    "refuses %s, naming the range",
    (value) => {
      expect(issuesOf(zDateOptional, value)).toEqual([
        ZodMessages.common.dateOutOfRange,
      ]);
    },
  );

  // `z.coerce.date()` is `new Date(value)`: 5 and true were 1970, 30 February was 2 March, and
  // a text or a time with no zone was read in the host's zone (#436 J22).
  it.each([
    5,
    true,
    {},
    "2025",
    "Jan 5 2020",
    "2025-02-30",
    "2025-02-30T00:00:00Z",
    "2025-13-01",
    "2025-01-01T00:00:00",
    "+012345-01-01T00:00:00Z",
  ])("refuses %j as no ISO date, once", (value) => {
    expect(issuesOf(zDateOptional, value)).toEqual([
      ZodMessages.common.invalidDate,
    ]);
  });
});

// example-domain:start
const METRIC_ID = "11111111-1111-4111-8111-111111111111";

// The bodies compare the two dates once both are read: on a refused date that comparison threw.
describe("the settings bodies", () => {
  it.each([
    ["0000-01-01", "0000-02-01", ZodMessages.common.dateOutOfRange],
    [5, 1_000_000_000, ZodMessages.common.invalidDate],
  ])("refuse the dates %j and %j on both", (startDate, deadlineDate, why) => {
    const dates = { timeFrameEnabled: true, startDate, deadlineDate };
    for (const result of [
      settingsBody.safeParse({ metricId: METRIC_ID, ...dates }),
      settingsBodyPartial.safeParse(dates),
    ]) {
      expect(formatZodIssues(result.error!)).toEqual([
        { field: "startDate", message: why },
        { field: "deadlineDate", message: why },
      ]);
    }
  });
});

describe("the analytics range", () => {
  const issues = (start: string, end: string) =>
    [
      getDashboardVizSchema.safeParse({ query: { start, end } }),
      getVisualizationSchema.safeParse({
        params: { metricId: METRIC_ID },
        query: { start, end },
      }),
    ].map((result) =>
      result.success
        ? []
        : result.error.issues.map((i) => [i.path.join("."), i.message]),
    );

  it("takes both ends of the range", () => {
    expect(issues("0001-01-01T00:00:00Z", "0001-01-02T00:00:00Z")).toEqual([
      [],
      [],
    ]);
    expect(issues("9999-12-30T00:00:00Z", "9999-12-31T23:59:59Z")).toEqual([
      [],
      [],
    ]);
  });

  it("refuses year 0 in either bound, naming the range", () => {
    const refused = (bound: string) => [
      `query.${bound}`,
      ZodMessages.common.dateOutOfRange,
    ];
    expect(issues("0000-01-01T00:00:00Z", "0001-01-02T00:00:00Z")).toEqual([
      [refused("start")],
      [refused("start")],
    ]);
    // One reason, not a second one from the rule that measures the range.
    expect(issues("0000-01-01T00:00:00Z", "9999-01-01T00:00:00Z")).toEqual([
      [refused("start")],
      [refused("start")],
    ]);
    expect(issues("0000-01-01T00:00:00Z", "0000-01-02T00:00:00Z")).toEqual([
      [refused("start"), refused("end")],
      [refused("start"), refused("end")],
    ]);
  });
});
// example-domain:end
