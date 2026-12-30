import fs from "node:fs";
import path from "node:path";
import {
  api,
  authHeader,
  // example-domain:start
  createMetric,
  createMetricLog,
  // example-domain:end
  createTestUser,
} from "../helpers/test-utils.js";
import { encodeInviteCursor } from "@/features/auth/infrastructure/http/invite-cursor.js";
import { encodeMembershipCursor } from "@/features/auth/infrastructure/http/membership-cursor.js";
import { models } from "@/infrastructure/db/models.js";

/**
 * #423 (ADR-0138): what the spec refuses, the API refuses, over HTTP. Each of these
 * answered 200 or 202 to a request that was read as something it did not say.
 */
type Schema = {
  $ref?: string;
  type?: string;
  enum?: string[];
  default?: unknown;
  example?: string;
  properties?: Record<string, Schema>;
};
type Parameter = { name: string; in: string; schema: Schema };
type Operation = { parameters?: Parameter[] };

const ROOT = path.resolve(__dirname, "../../..");
const { name: packageName } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"),
) as { name: string };
const spec = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, "docs/reference/api", `${packageName}-openapi.json`),
    "utf-8",
  ),
) as { paths: Record<string, Record<string, Operation>> };

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000099";

describe("a query parameter sent twice (#423 K23)", () => {
  // example-domain:start
  const START = "2025-01-01T00:00:00Z";
  const END = "2025-01-08T00:00:00Z";
  const BY_NAME: Record<string, string> = {
    after: "", // blank is the first page
    bucket: "1d", // the first of its enum is too fine for the default range
    tz: "UTC",
    last: "7d",
    start: START,
    startDate: START,
    end: END,
    endDate: END,
  };
  // example-domain:end

  /** A value the route takes, by the parameter's type. */
  const sample = (name: string, schema: Schema): string => {
    const value =
      schema.enum?.[0] ??
      { integer: "1", number: "1", boolean: "true", string: "x" }[
        schema.type ?? ""
      ] ??
      schema.default;
    if (typeof value !== "string") throw new Error(`No sample for ${name}`);
    return value;
  };
  // example-domain:start
  /** What a route needs beside the parameter under test. */
  const beside = (route: string, name: string, metricId: string) => {
    const needed: Record<string, string> = route.startsWith("/metric-logs/")
      ? { metricId }
      : {};
    if (name === "start") needed.end = END;
    if (name === "end") needed.start = START;
    delete needed[name];
    return Object.entries(needed);
  };
  // example-domain:end
  /** An object parameter is one parameter per property: `filter[name]`. */
  const flat = ({ name, schema }: Parameter): [string, Schema][] =>
    schema.properties
      ? Object.entries(schema.properties).map(([key, value]) => [
          `${name}[${key}]`,
          value,
        ])
      : [[name, schema]];

  const operations = Object.entries(spec.paths).flatMap(([route, methods]) =>
    Object.entries(methods).flatMap(([method, { parameters = [] }]) => {
      const query = parameters.filter((parameter) => parameter.in === "query");
      return query.length ? [{ method, route, query }] : [];
    }),
  );

  it("is read from every operation with a query", () => {
    expect(operations.map(({ route }) => route)).toEqual(
      expect.arrayContaining([
        // example-domain:start
        "/metrics",
        // example-domain:end
        "/organizations/{id}/members",
      ]),
    );
    expect(operations.every(({ method }) => method === "get")).toBe(true);
  });

  it.each(operations)("is refused on $route", async ({ route, query }) => {
    const { token, user } = await createTestUser();
    const membership = await models.Membership.findOne({
      where: { userId: user.id },
      rejectOnEmpty: true,
    });
    // The path id of a route.
    const ids: Record<string, string> = {
      "/organizations/{id}/members": membership.organizationId,
      "/organizations/{id}/invites": membership.organizationId,
    };
    // A value the parameter's type alone does not give, by its name.
    const values: Record<string, string> = {};
    const cursors: Record<string, string> = {
      "/organizations": encodeMembershipCursor(membership),
      "/organizations/{id}/members": encodeMembershipCursor(membership),
      "/organizations/{id}/invites": encodeInviteCursor({
        createdAt: membership.joinedAt,
        id: membership.id,
      }),
    };
    // example-domain:start
    const { metric } = await createMetric(token);
    const { log } = await createMetricLog(token, metric.id);
    Object.assign(ids, {
      "/metrics/{id}": metric.id,
      "/metric-logs/{id}": log.id,
      "/analytics/metrics/{metricId}": metric.id,
    });
    Object.assign(values, BY_NAME, {
      metricId: metric.id,
      categoryId: metric.id,
    });
    // example-domain:end
    const url = `/api/v1${route.replace(/\{\w+\}/, ids[route] ?? UNKNOWN_ID)}`;
    const send = async (pairs: [string, string][]) => {
      const res = await api
        .get(`${url}?${new URLSearchParams(pairs)}`)
        .set("Authorization", authHeader(token));
      return { status: res.status, errors: res.body.errors };
    };

    for (const [name, schema] of query.flatMap(flat)) {
      const key = name.replace(/^filter\[(.*)\]$/, "$1");
      const value =
        name === "after" && cursors[route]
          ? cursors[route]
          : (values[key] ?? sample(key, schema));
      const rest: [string, string][] = [];
      // example-domain:start
      rest.push(...beside(route, name, metric.id));
      // example-domain:end

      // Once is fine, so the 400s below are about the repeat and not the value.
      expect({ name, ...(await send([...rest, [name, value]])) }).toEqual({
        name,
        status: 200,
        errors: undefined,
      });
      for (const pairs of [
        [
          [name, value],
          [name, value],
        ],
        [[`${name}[]`, value]],
      ] as [string, string][][]) {
        const { status, errors } = await send([...rest, ...pairs]);
        expect({ pairs, status }).toEqual({ pairs, status: 400 });
        expect(JSON.stringify(errors)).toContain(key);
      }
    }
  });

  it("says what is wrong with it", async () => {
    const { token } = await createTestUser();

    const res = await api
      .get("/api/v1/organizations?limit=1&limit=2")
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({
        field: "limit",
        message: "Must be a whole number written in digits",
      }),
    ]);
  });
});

// example-domain:start
describe("include on GET /metrics/{id} (#423 K24)", () => {
  const get = async (include: string) => {
    const { token } = await createTestUser();
    const { metric } = await createMetric(token);
    return api
      .get(`/api/v1/metrics/${metric.id}`)
      .set("Authorization", authHeader(token))
      .query({ include });
  };

  it.each(["settings,", ",settings", "settings, logs", " settings", "", ","])(
    "refuses %j, as the spec's pattern does",
    async (include) => {
      const res = await get(include);

      expect(res.status).toBe(400);
      expect(res.body.errors).toEqual([
        expect.objectContaining({ field: "query.include" }),
      ]);
    },
  );

  // The last is what the frontend sends.
  it.each(["flat", "full", "settings", "category,logs,settings"])(
    "takes %j",
    async (include) => {
      expect((await get(include)).status).toBe(200);
    },
  );
});
// example-domain:end

// example-domain:start
describe("the count of a dummy-data request (#423 K22)", () => {
  const ROUTES = [
    { route: "/metrics/dummy", created: 201 },
    { route: "/metric-logs/{metricId}/dummy", created: 202 },
    { route: "/metric-categories/dummy", created: 201 },
  ];

  it.each(ROUTES)("is a whole number on $route", async ({ route, created }) => {
    const { token } = await createTestUser();
    const { metric } = await createMetric(token);
    const generate = (count: unknown) =>
      api
        .post(`/api/v1${route.replace("{metricId}", metric.id)}`)
        .set("Authorization", authHeader(token))
        .send({ count });
    const rows = async () => ({
      metrics: await models.Metric.count(),
      logs: await models.MetricLog.count(),
      categories: await models.MetricCategory.count(),
    });
    const before = await rows();

    for (const count of ["0x10", " 5 ", "5", true, [5], 1.5, null]) {
      const res = await generate(count);
      expect({ count, status: res.status }).toEqual({ count, status: 400 });
      expect(res.body.errors).toEqual([
        expect.objectContaining({ field: "body.count" }),
      ]);
    }
    expect(await rows()).toEqual(before);

    expect((await generate(2)).status).toBe(created);
  });
});

// The issue asks for the field to be refused. The frontend's edit form sends it, so the
// owner chose to refuse only a value that would have been ignored.
describe("metricId on PUT /metric-settings/{id} (#423 K27)", () => {
  const setup = async () => {
    const { token } = await createTestUser();
    const { metric } = await createMetric(token);
    const { metric: other } = await createMetric(token);
    const settings = await models.MetricSettings.findOne({
      where: { metricId: metric.id },
      rejectOnEmpty: true,
    });
    const put = (body: object) =>
      api
        .put(`/api/v1/metric-settings/${settings.id}`)
        .set("Authorization", authHeader(token))
        .send(body);
    return { metric, other, settings, put };
  };
  const CHANGE = { alertEnabled: true, alertThresholds: 70 };

  it("is taken when it names the settings' own metric, in either case", async () => {
    const { metric, put } = await setup();

    for (const metricId of [metric.id, metric.id.toUpperCase()]) {
      const res = await put({ ...CHANGE, metricId });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ ...CHANGE, metricId: metric.id });
    }
  });

  it("is refused when it names another metric, and nothing is saved", async () => {
    const { other, settings, put } = await setup();
    const before = settings.toJSON();

    for (const metricId of [other.id, UNKNOWN_ID]) {
      const res = await put({ ...CHANGE, metricId });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "metricId must be the metric these settings belong to.",
      );
    }

    await settings.reload();
    expect(settings.toJSON()).toEqual(before);
  });
});

// The same rule on a log (#436 J23): it answered 200 and kept the log where it was.
describe("metricId on PUT /metric-logs/{id} (#436 J23)", () => {
  const setup = async () => {
    const { token } = await createTestUser();
    const { metric } = await createMetric(token);
    const { metric: other } = await createMetric(token);
    const { log } = await createMetricLog(token, metric.id, { logValue: 5 });
    const put = (body: object) =>
      api
        .put(`/api/v1/metric-logs/${log.id}`)
        .set("Authorization", authHeader(token))
        .send(body);
    return { metric, other, log, put };
  };

  it("is taken when it names the log's own metric, in either case", async () => {
    const { metric, put } = await setup();

    for (const metricId of [metric.id, metric.id.toUpperCase()]) {
      const res = await put({ logValue: 7, metricId });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        logValue: 7,
        metricId: metric.id,
      });
    }
  });

  it("is refused when it names another metric, and nothing is saved", async () => {
    const { other, log, put } = await setup();
    const row = await models.MetricLog.findByPk(log.id, {
      rejectOnEmpty: true,
    });
    const before = row.toJSON();

    for (const metricId of [other.id, UNKNOWN_ID]) {
      const res = await put({ logValue: 7, metricId });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "metricId must be the metric this log belongs to.",
      );
    }

    await row.reload();
    expect(row.toJSON()).toEqual(before);
  });
});
// example-domain:end
