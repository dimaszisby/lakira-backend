import { METRIC_LIST_SORTS } from "@/features/public/metric/infrastructure/http/metric-cursor.js";
import { METRIC_LOG_LIST_SORTS } from "@/features/public/metric-log/infrastructure/http/metric-log-cursor.js";
import { METRIC_CATEGORY_LIST_SORTS } from "@/features/public/metric-category/infrastructure/http/metric-category-cursor.js";
import { METRIC_SETTINGS_LIST_SORTS } from "@/features/public/metric-settings/infrastructure/http/metric-settings-cursor.js";
import {
  api,
  authHeader,
  createCategory,
  createMetric,
  createMetricLog,
  createTestUser,
} from "../helpers/test-utils.js";

// #317 Y12, Y21 and Q20 (kit security-p3-2026-11-14, AC-Y12; ADR-0112): a
// list's `after` cursor is checked by the query schema, so a hand-made one
// answers 400 on `query.after` and never reaches the SQL, where it answered 500.

const encode = (payload: unknown) =>
  Buffer.from(JSON.stringify(payload)).toString("base64url");
const ID = "00000000-0000-4000-8000-0000000000aa";

const LISTS = [
  { path: "/api/v1/metrics", sort: "-createdAt", key: "createdAt" },
  { path: "/api/v1/metric-logs", sort: "-createdAt", key: "createdAt" },
  { path: "/api/v1/metric-categories", sort: "-createdAt", key: "createdAt" },
  { path: "/api/v1/metric-settings", sort: "-createdAt", key: "createdAt" },
] as const;

const handMade = (sort: string, key: string) => ({
  "an id that is not a UUID": encode({
    sort,
    id: "x' OR 1=1",
    [key]: new Date().toISOString(),
  }),
  "a date that does not parse": encode({ sort, id: ID, [key]: "not-a-date" }),
  // Year 0 round-trips through toISOString, and Postgres has no year 0
  // (#317 PR 2 review M1).
  "a date in year 0": encode({
    sort,
    id: ID,
    [key]: "0000-01-01T00:00:00.000Z",
  }),
  "a date before year 1": encode({
    sort,
    id: ID,
    [key]: "-000001-01-01T00:00:00.000Z",
  }),
  "a cursor with characters base64url does not use": `${encode({
    sort,
    id: ID,
    [key]: new Date().toISOString(),
  })}!!`,
  "a cursor with no key for its sort": encode({ sort, id: ID }),
  "a JSON array": encode([1, 2]),
  "a value that is not JSON": "QUJD",
});

describe("list cursors", () => {
  let token: string;

  beforeEach(async () => {
    ({ token } = await createTestUser());
    const { metric } = await createMetric(token);
    await createMetric(token);
    await createMetricLog(token, metric.id, { logValue: 1 });
    await createMetricLog(token, metric.id, { logValue: 2 });
    await createCategory(token);
    await createCategory(token);
  });

  // Review L2: a cursor the API hands out, for every sort, pages against the
  // database, so the codec never refuses one of its own.
  describe.each([
    ...METRIC_LIST_SORTS.map((sort) => ["/api/v1/metrics", sort]),
    ...METRIC_LOG_LIST_SORTS.map((sort) => ["/api/v1/metric-logs", sort]),
    ...METRIC_CATEGORY_LIST_SORTS.map((sort) => [
      "/api/v1/metric-categories",
      sort,
    ]),
    ...METRIC_SETTINGS_LIST_SORTS.map((sort) => [
      "/api/v1/metric-settings",
      sort,
    ]),
  ])("%s sorted by %s", (path, sort) => {
    it("pages to a second, different row with its own cursor", async () => {
      const first = await api
        .get(path)
        .query({ sort, limit: 1 })
        .set("Authorization", authHeader(token));
      expect(first.status).toBe(200);
      const after = first.body.data.nextCursor;
      expect(typeof after).toBe("string");

      const second = await api
        .get(path)
        .query({ sort, limit: 1, after })
        .set("Authorization", authHeader(token));
      expect(second.status).toBe(200);
      expect(second.body.data.items).toHaveLength(1);
      expect(second.body.data.items[0].id).not.toBe(
        first.body.data.items[0].id,
      );
    });
  });

  describe.each(LISTS)("$path", ({ path, sort, key }) => {
    it.each(Object.entries(handMade(sort, key)))(
      "refuses %s with 400 on after",
      async (_name, after) => {
        const res = await api
          .get(path)
          .query({ sort, after })
          .set("Authorization", authHeader(token));

        expect(res.status).toBe(400);
        expect(res.body.errors).toEqual([
          { field: "query.after", message: "Invalid cursor" },
        ]);
      },
    );

    it("ignores a cursor written for another sort, as before", async () => {
      const first = await api
        .get(path)
        .query({ sort, limit: 1 })
        .set("Authorization", authHeader(token));
      const other = sort.startsWith("-") ? sort.slice(1) : `-${sort}`;
      const res = await api
        .get(path)
        .query({ sort: other, limit: 2, after: first.body.data.nextCursor })
        .set("Authorization", authHeader(token));
      expect(res.status).toBe(200);
      expect(res.body.data.items).toHaveLength(2);
    });

    it("pages with the cursor it handed out", async () => {
      const first = await api
        .get(path)
        .query({ sort, limit: 1 })
        .set("Authorization", authHeader(token));
      expect(first.status).toBe(200);
      const after = first.body.data.nextCursor;
      expect(typeof after).toBe("string");

      const second = await api
        .get(path)
        .query({ sort, limit: 1, after })
        .set("Authorization", authHeader(token));
      expect(second.status).toBe(200);
      expect(second.body.data.items).toHaveLength(1);
      expect(second.body.data.items[0].id).not.toBe(
        first.body.data.items[0].id,
      );
    });

    it("treats a blank cursor as none", async () => {
      const res = await api
        .get(path)
        .query({ sort, after: "  " })
        .set("Authorization", authHeader(token));
      expect(res.status).toBe(200);
    });
  });
});
