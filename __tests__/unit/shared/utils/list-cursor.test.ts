import { defineListCursor, sortField } from "@/shared/utils/list-cursor.js";
// example-domain:start
import { metricCursor } from "@/features/public/metric/infrastructure/metric-cursor.js";
import { metricLogCursor } from "@/features/public/metric-log/infrastructure/metric-log-cursor.js";
import { metricCategoryCursor } from "@/features/public/metric-category/infrastructure/metric-category-cursor.js";
import { metricSettingsCursor } from "@/features/public/metric-settings/infrastructure/metric-settings-cursor.js";
// example-domain:end

// #317 Y12, Q20 (ADR-0112): a list cursor decodes only to the shape its list
// wrote, so nothing the client made up reaches the SQL.

const ID = "00000000-0000-4000-8000-0000000000aa";
const AT = "2026-12-10T08:00:00.000Z";
const raw = (payload: unknown) =>
  Buffer.from(JSON.stringify(payload)).toString("base64url");

const codec = defineListCursor({
  sorts: ["createdAt", "-createdAt", "rank", "-rank", "flag"] as const,
  fields: {
    createdAt: "date",
    rank: "number",
    label: "string",
    flag: "boolean",
  },
  keyOf: (sort) => sortField(sort) as "createdAt" | "rank" | "flag",
});

describe("defineListCursor", () => {
  it("takes a cursor carrying the longest name a metric can have", () => {
    const named = defineListCursor({
      sorts: ["name"] as const,
      fields: { nameLower: "string" },
      keyOf: () => "nameLower",
    });
    const cursor = {
      sort: "name" as const,
      id: ID,
      nameLower: "\u0130\u{1F600}\u0001".repeat(43),
    };
    expect(named.decode(named.encode(cursor))).toEqual(cursor);
  });

  it("takes the first and last years Postgres stores", () => {
    for (const createdAt of [
      "0001-01-01T00:00:00.000Z",
      "9999-12-31T23:59:59.999Z",
    ]) {
      expect(
        codec.decode(raw({ sort: "createdAt", id: ID, createdAt })),
      ).not.toBeNull();
    }
  });

  it("decodes what it encodes", () => {
    const cursor = { sort: "-createdAt" as const, id: ID, createdAt: AT };
    expect(codec.decode(codec.encode(cursor))).toEqual(cursor);
  });

  it("writes the bytes the repositories wrote before, so a cursor already out still pages", () => {
    const before = Buffer.from(
      JSON.stringify({ sort: "-createdAt", id: ID, createdAt: AT }),
    ).toString("base64url");
    expect(codec.encode({ sort: "-createdAt", id: ID, createdAt: AT })).toBe(
      before,
    );
  });

  it("keeps the other fields it declares, of their kinds, and drops the rest", () => {
    expect(
      codec.decode(
        raw({
          sort: "rank",
          id: ID,
          rank: 2.5,
          label: "x",
          flag: false,
          sql: 1,
        }),
      ),
    ).toEqual({ sort: "rank", id: ID, rank: 2.5, label: "x", flag: false });
  });

  it.each([
    ["not base64url of JSON", "QUJD"],
    ["not base64 at all", "%%%"],
    ["a JSON array", raw([1, 2])],
    ["a JSON number", raw(42)],
    ["JSON null", raw(null)],
    ["an unknown sort", raw({ sort: "name", id: ID, createdAt: AT })],
    ["no sort", raw({ id: ID, createdAt: AT })],
    [
      "an id that is not a UUID",
      raw({ sort: "createdAt", id: "1 OR 1=1", createdAt: AT }),
    ],
    [
      "an id that is not a string",
      raw({ sort: "createdAt", id: 7, createdAt: AT }),
    ],
    ["no key for its sort", raw({ sort: "createdAt", id: ID })],
    [
      "a date that does not parse",
      raw({ sort: "createdAt", id: ID, createdAt: "nope" }),
    ],
    [
      "a date in another form",
      raw({ sort: "createdAt", id: ID, createdAt: "2026-12-10" }),
    ],
    [
      "a date out of range",
      raw({
        sort: "createdAt",
        id: ID,
        createdAt: "+275760-09-13T00:00:00.001Z",
      }),
    ],
    [
      "a date in year 0",
      raw({ sort: "createdAt", id: ID, createdAt: "0000-01-01T00:00:00.000Z" }),
    ],
    [
      "a date before year 1",
      raw({
        sort: "createdAt",
        id: ID,
        createdAt: "-000001-01-01T00:00:00.000Z",
      }),
    ],
    [
      "a date after year 9999",
      raw({
        sort: "createdAt",
        id: ID,
        createdAt: "+010000-01-01T00:00:00.000Z",
      }),
    ],
    [
      "a field set to null",
      raw({ sort: "createdAt", id: ID, createdAt: null }),
    ],
    [
      "characters base64url does not use",
      raw({ sort: "createdAt", id: ID, createdAt: AT }) + "!",
    ],
    ["base64 padding", raw({ sort: "createdAt", id: ID, createdAt: AT }) + "="],
    ["a value over 4096 characters", "A".repeat(4097)],
    ["an empty value", ""],
    ["a number given as a string", raw({ sort: "rank", id: ID, rank: "2" })],
    [
      "a number that is not finite",
      '{"sort":"rank","id":"' + ID + '","rank":1e999}',
    ],
    [
      "a boolean given as a string",
      raw({ sort: "flag", id: ID, flag: "true" }),
    ],
    [
      "another field of the wrong kind",
      raw({ sort: "createdAt", id: ID, createdAt: AT, label: 3 }),
    ],
  ])("refuses %s", (_name, value) => {
    const input = value.startsWith("{")
      ? Buffer.from(value).toString("base64url")
      : value;
    expect(codec.decode(input)).toBeNull();
  });
});

// example-domain:start
describe("the four lists' cursors", () => {
  it.each([
    [
      "metrics",
      metricCursor,
      {
        sort: "-name",
        id: ID,
        nameLower: "a",
        createdAt: AT,
        updatedAt: AT,
        logCount: 0,
      },
    ],
    [
      "metric logs",
      metricLogCursor,
      { sort: "logValue", id: ID, logValue: 1.5 },
    ],
    [
      "metric categories",
      metricCategoryCursor,
      { sort: "-metricCount", id: ID, metricCount: 3 },
    ],
    [
      "metric settings",
      metricSettingsCursor,
      { sort: "isActive", id: ID, isActive: true },
    ],
  ] as const)("%s round-trips the cursor it writes", (_name, list, cursor) => {
    expect((list as typeof metricCursor).decode(raw(cursor))).toEqual(cursor);
  });

  it("names the key of a name sort nameLower", () => {
    expect(metricCursor.decode(raw({ sort: "name", id: ID }))).toBeNull();
    expect(
      metricCategoryCursor.decode(
        raw({ sort: "-name", id: ID, nameLower: "a" }),
      ),
    ).toEqual({ sort: "-name", id: ID, nameLower: "a" });
  });
});
// example-domain:end
