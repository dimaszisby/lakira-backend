import fs from "fs";
import path from "path";
// example-domain:start
import { z } from "zod";
import { zDateOptional } from "@/constants/zod/zod-rules.js";
import { getDashboardVizSchema } from "@/features/public/analytics/infrastructure/http/schema.zod.js";
import {
  listMetricQueryDocSchema,
  metricBody,
} from "@/features/public/metric/infrastructure/http/schema.zod.js";
import {
  listCategoriesQuery,
  metricCategoryBody,
} from "@/features/public/metric-category/infrastructure/http/schema.zod.js";
import {
  aggregatedStatsQuery,
  listMetricLogsViaCursorSchema,
  metricLogBody,
} from "@/features/public/metric-log/infrastructure/http/schema.zod.js";
import {
  listMetricSettingsViaCursorSchema,
  settingsBody,
  settingsBodyPartial,
  updateDisplayOptionsSchema,
} from "@/features/public/metric-settings/infrastructure/http/schema.zod.js";
// example-domain:end
import { updateUserBody } from "@/features/shared/auth/infrastructure/http/schema.zod.js";

/**
 * Issue #371 (ADR-0107). What the spec admits, the API accepts, or the spec says it refuses
 * it. The contract hook used to rewrite these values out of its positive cases, so a wrong
 * 400 on the fields could not show. Each rule the spec can state as a schema is pinned here,
 * and each rule it states in prose names itself in the description the hook relies on. Where
 * the spec states a rule, the API's own validator is asked the same question.
 *
 * This reads the committed spec, which `docs:openapi:check` keeps equal to what the generator
 * writes.
 */
type Schema = {
  type?: string | string[];
  format?: string;
  pattern?: string;
  description?: string;
  required?: string[];
  additionalProperties?: boolean;
  $ref?: string;
  maxLength?: number;
  maxItems?: number;
  items?: Schema;
  oneOf?: Schema[];
  properties?: Record<string, Schema>;
  if?: Schema;
  then?: Schema;
  else?: Schema;
  not?: Schema;
  const?: unknown;
  enum?: unknown[];
  propertyNames?: Schema;
  allOf?: Schema[];
  anyOf?: Schema[];
};
type Parameter = { name: string; in: string; description?: string };
type Operation = {
  description?: string;
  parameters?: Parameter[];
  requestBody?: { content: Record<string, { schema: Schema }> };
};
type Spec = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema> };
};

const ROOT = path.resolve(__dirname, "../..");
const { name: packageName } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"),
) as { name: string };
const spec = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, "docs/reference/api", `${packageName}-openapi.json`),
    "utf-8",
  ),
) as Spec;
const schemas = spec.components.schemas;
const HOOK = fs.readFileSync(
  path.join(ROOT, "tests/contract/hooks/seeded_ids.py"),
  "utf-8",
);

// example-domain:start
const BOTH_DATES = {
  required: ["startDate", "deadlineDate"],
  properties: {
    startDate: { type: "string", format: "date-time" },
    deadlineDate: { type: "string", format: "date-time" },
  },
};
const TIME_FRAME_ON = {
  properties: { timeFrameEnabled: { const: true } },
  required: ["timeFrameEnabled"],
};
// example-domain:end

/** Every schema in the spec, nested ones included. */
function* walk(node: unknown): Generator<Schema> {
  if (Array.isArray(node)) {
    for (const item of node) yield* walk(item);
    return;
  }
  if (node && typeof node === "object") {
    yield node as Schema;
    for (const value of Object.values(node)) yield* walk(value);
  }
}

/** The text fields of a request body, by path, that state no longest value. */
function* unboundedText(schema: Schema, at: string): Generator<string> {
  if (schema.$ref) {
    yield* unboundedText(schemas[schema.$ref.split("/").pop()!]!, at);
    return;
  }
  const bounded =
    schema.maxLength !== undefined ||
    schema.enum !== undefined ||
    schema.const !== undefined ||
    ["uuid", "date-time", "date"].includes(schema.format ?? "");
  if ([schema.type].flat().includes("string") && !bounded) yield at;
  for (const [name, property] of Object.entries(schema.properties ?? {})) {
    yield* unboundedText(property, `${at}.${name}`);
  }
  if (schema.items) yield* unboundedText(schema.items, `${at}[]`);
  for (const part of [schema.allOf, schema.anyOf, schema.oneOf].flat()) {
    if (part) yield* unboundedText(part, at);
  }
}

// ADR-0143.
describe("the longest value a request may send", () => {
  // Compared or hashed, never stored as sent. A field that is stored gets a limit instead.
  const NEVER_STORED = [
    "password",
    "passwordConfirmation",
    "currentPassword",
    "token",
  ];

  it("is stated for every text field of every request body", () => {
    const unbounded = Object.entries(spec.paths).flatMap(([route, methods]) =>
      Object.entries(methods).flatMap(([method, { requestBody }]) =>
        Object.values(requestBody?.content ?? {}).flatMap(({ schema }) => [
          ...unboundedText(schema, `${method.toUpperCase()} ${route} body`),
        ]),
      ),
    );
    // Proves the walk reads the spec: these are there today.
    expect(unbounded).toContain("POST /auth/login body.password");
    expect(
      unbounded.filter(
        (at) => !NEVER_STORED.includes(at.slice(at.lastIndexOf(".") + 1)),
      ),
    ).toEqual([]);
  });

  // example-domain:start
  it("is 64 for the two display options, and 1,000 points for a trend", () => {
    const patch =
      schemas.UpdateDisplayOptionsRequest!.properties!.displayOptions!;
    for (const field of ["chartType", "color"]) {
      expect(patch.properties![field]!.maxLength).toBe(64);
    }
    expect(schemas.TrendResponse!.maxItems).toBe(1000);
  });
  // example-domain:end
});

describe("request rules in the OpenAPI spec (#371)", () => {
  it("refuses the profile's two credentials by name, and leaves the body open as the route does", () => {
    const profile = schemas.UpdateUserRequest!;
    expect(profile.additionalProperties).toBeUndefined();
    expect(profile.propertyNames).toEqual({
      not: { enum: ["password", "email"] },
    });
    expect(profile.description).toContain("`password` and `email`");

    const refused = (body: object) => !updateUserBody.safeParse(body).success;
    for (const key of profile.propertyNames!.not!.enum as string[]) {
      expect(refused({ [key]: "x" })).toBe(true);
    }
    expect(refused({ role: "admin", isPublicProfile: true })).toBe(false);
  });

  // example-domain:start
  it("gives a display option patch a pattern that admits exactly what the route accepts", () => {
    const display =
      schemas.UpdateDisplayOptionsRequest!.properties!.displayOptions!;
    const patterns = ["chartType", "color"].map(
      (field) => display.properties![field]!.pattern!,
    );
    expect(new Set(patterns).size).toBe(1);
    // Python's `re` reads this pattern for the contract run, and its `\s` is not
    // JavaScript's, so the pattern spells the set out.
    expect(patterns[0]).not.toMatch(/\\s|\\S/);

    const pattern = new RegExp(patterns[0]!);
    const routeAccepts = (text: string) =>
      updateDisplayOptionsSchema.safeParse({
        params: { id: "11111111-aaaa-4aaa-8aaa-000000000001" },
        body: { displayOptions: { chartType: text } },
      }).success;
    const wrong: string[] = [];
    // Every BMP code point alone, inside text, and at both ends of it. A lone surrogate is
    // left out: the route refuses it, the description says so, and a pattern cannot.
    for (let c = 0; c <= 0xffff; c += 1) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const ch = String.fromCharCode(c);
      for (const text of [ch, `a${ch}b`, `${ch}a${ch}`]) {
        if (pattern.test(text) !== routeAccepts(text)) {
          wrong.push(`${c.toString(16)}:${JSON.stringify(text)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("requires both dates on a create that turns the time frame on", () => {
    const create = schemas.CreateMetricSettingsRequest!;
    expect(create.if).toEqual(TIME_FRAME_ON);
    expect(create.then).toEqual(BOTH_DATES);
    expect(create.description).toContain(
      "`deadlineDate` must fall on a later day than `startDate` whenever both are sent",
    );
  });

  it("requires both dates on an update that turns the time frame on or sends a date alone", () => {
    const update = schemas.UpdateMetricSettingsRequest!;
    expect(update.if).toEqual(TIME_FRAME_ON);
    expect(update.then).toEqual(BOTH_DATES);
    expect(update.else).toEqual({
      if: {
        not: { required: ["timeFrameEnabled"] },
        anyOf: [{ required: ["startDate"] }, { required: ["deadlineDate"] }],
      },
      then: BOTH_DATES,
    });
    expect(update.allOf).toEqual([
      {
        if: {
          properties: { alertEnabled: { const: true } },
          required: ["alertEnabled"],
        },
        then: {
          required: ["alertThresholds"],
          properties: { alertThresholds: { type: "integer" } },
        },
      },
    ]);
    expect(update.description).toContain(
      "`deadlineDate` must fall on a later UTC day than `startDate`",
    );
  });

  // The dates are stored as days, so the route compares days: a later instant on the
  // start's UTC day answered 500 from the database before (#371).
  it.each([
    ["the next UTC day", "2024-01-01T23:30:00Z", "2024-01-02T00:30:00Z", true],
    [
      "later the same UTC day",
      "2024-01-01T00:00:00Z",
      "2024-01-01T12:00:00Z",
      false,
    ],
    ["the same instant", "2024-01-01T00:00:00Z", "2024-01-01T00:00:00Z", false],
    ["an earlier day", "2024-01-02T00:00:00Z", "2024-01-01T00:00:00Z", false],
  ])(
    "decides a deadline on %s by its UTC day, on create and on update",
    (_label, startDate, deadlineDate, accepted) => {
      const dates = { timeFrameEnabled: true, startDate, deadlineDate };
      expect(
        settingsBody.safeParse({
          metricId: "11111111-aaaa-4aaa-8aaa-000000000001",
          ...dates,
        }).success,
      ).toBe(accepted);
      expect(settingsBodyPartial.safeParse(dates).success).toBe(accepted);
    },
  );
  // example-domain:end

  // Schemathesis 4.4.4's coverage phase recurses on such an `allOf` until Hypothesis aborts
  // the worker, and the run still exits 0 having skipped the operation.
  it("puts no conditional in an allOf of more than one schema", () => {
    const offending = [...walk(spec)].filter(
      (schema) =>
        (schema.allOf?.length ?? 0) > 1 &&
        schema.allOf!.some((sub) => [...walk(sub)].some((s) => "if" in s)),
    );
    expect(offending).toEqual([]);
  });

  // example-domain:start
  it.each(["/analytics/metrics/{metricId}", "/analytics/dashboard"])(
    "states every range rule of %s in its parameters",
    (route) => {
      const described = Object.fromEntries(
        spec.paths[route]!.get!.parameters!.map((p) => [
          p.name,
          p.description ?? "",
        ]),
      );
      expect(described.start).toContain("only one of `start` and `end`");
      expect(described.end).toContain("at or before `start` is refused");
      expect(described.last).toContain("a request with both is refused");
      expect(described.last).toContain("`VIZ_MAX_BUCKETS`");
      expect(described.last).toContain("30d default");
      expect(described.tz).toContain("not a zone is refused");
    },
  );
  // example-domain:end
});

// example-domain:start
// #421 (ADR-0137). The contract run sends what the pattern admits, whatever the format says: a
// pattern that only refused year 0 admitted "", which the API answers 400.
describe("the other request dates' pattern", () => {
  type Described = { schema: Schema; description?: string };
  const METRIC_ID = "11111111-1111-4111-8111-111111111111";
  const accepts =
    (
      schema: { safeParse: (value: unknown) => { success: boolean } },
      rest: Record<string, unknown> = {},
    ) =>
    (field: string, value: string) =>
      schema.safeParse({ ...rest, [field]: value }).success;
  const inBody = (name: string, field: string): Described[] =>
    [...walk(schemas[name]!)]
      .map((schema) => schema.properties?.[field])
      .filter((schema) => schema?.description !== undefined)
      .map((schema) => ({ schema: schema!, description: schema!.description }));
  const inStats = (field: string): Described[] =>
    (
      spec.paths["/metric-logs/stats"]!.get!.parameters! as (Parameter &
        Described)[]
    ).filter((p) => p.name === field);

  const DATE_TIMES = [
    "2024-01-01T00:00:00Z",
    "2024-01-01T00:00:00.123456Z",
    "2024-02-29T23:59:59+07:00",
    "2024-01-01T00:00:00-12:00",
    "0001-01-01T00:00:00Z",
    "9999-12-31T23:59:59.999Z",
  ];
  const DAYS = ["2024-01-01", "2024-02-29", "0001-01-01", "9999-12-31"];
  const NEITHER = [
    "",
    " ",
    "2024",
    "2023-02-29",
    "2023-02-29T00:00:00Z",
    "2024-01-01T00:00:00",
    "2024-01-01T24:00:00Z",
    "2024-01-01t00:00:00z",
    "2024-01-01T00:00:00Z\n",
    "0000-06-01",
    "0000-06-01T00:00:00Z",
    "0001-01-01T00:00:00+14:00",
    "9999-12-31T23:59:59-12:00",
    "+012345-01-01T00:00:00Z",
  ];

  const log = { metricId: METRIC_ID, type: "manual", logValue: 1 };
  const settings = { metricId: METRIC_ID };
  it.each([
    {
      name: "CreateMetricLogRequest.loggedAt",
      field: "loggedAt",
      found: inBody("CreateMetricLogRequest", "loggedAt"),
      route: accepts(metricLogBody, log),
      days: false,
    },
    {
      name: "UpdateMetricLogRequest.loggedAt",
      field: "loggedAt",
      found: inBody("UpdateMetricLogRequest", "loggedAt"),
      route: accepts(metricLogBody.partial()),
      days: false,
    },
    ...["startDate", "endDate"].map((field) => ({
      name: `the stats' ${field}`,
      field,
      found: inStats(field),
      route: accepts(aggregatedStatsQuery, { metricId: METRIC_ID }),
      days: false,
    })),
    ...["startDate", "deadlineDate"].flatMap((field) => [
      {
        name: `CreateMetricSettingsRequest.${field}`,
        field,
        found: inBody("CreateMetricSettingsRequest", field),
        route: accepts(settingsBody, settings),
        days: true,
      },
      {
        // An update that sends one date sends the other.
        name: `UpdateMetricSettingsRequest.${field}`,
        field,
        found: inBody("UpdateMetricSettingsRequest", field),
        route: (_field: string, value: string) =>
          zDateOptional.safeParse(value).success,
        days: true,
      },
    ]),
  ])(
    "admits on $name only dates the route accepts, and gives the range",
    ({ field, found, route, days }) => {
      expect(found.length).toBeGreaterThan(0);
      for (const { schema, description } of found) {
        expect(schema.format).toBe("date-time");
        expect(description).toContain("Years 1 to 9999, in UTC");
        const pattern = new RegExp(schema.pattern!);
        const admitted = [...DATE_TIMES, ...DAYS, ...NEITHER].filter((value) =>
          pattern.test(value),
        );
        expect(admitted).toEqual([...DATE_TIMES, ...(days ? DAYS : [])]);
        expect(admitted.filter((value) => !route(field, value))).toEqual([]);
      }
    },
  );
});

describe("the analytics range's date-time pattern (#371)", () => {
  it.each(["/analytics/metrics/{metricId}", "/analytics/dashboard"])(
    "admits on %s exactly the timestamps the route accepts",
    (route) => {
      const params = spec.paths[route]!.get!.parameters! as (Parameter & {
        schema: Schema;
      })[];
      const [start, end] = ["start", "end"].map(
        (name) =>
          new RegExp(params.find((p) => p.name === name)!.schema.pattern!),
      );
      const routeAccepts = (value: string) =>
        getDashboardVizSchema.safeParse({
          query: { start: value, end: "2999-01-01T00:00:00Z" },
        }).success;
      for (const value of [
        "2024-01-01T00:00:00Z",
        "2024-01-01T00:00:00.123456Z",
        "2024-02-29T00:00:00Z",
        "2023-02-29T00:00:00Z",
        "2024-01-01T00:00:00+07:00",
        "2024-01-01t00:00:00z",
        "2024-01-01T00:00Z",
        "2024-01-01T00:00:00",
        "2024-01-01T24:00:00Z",
        // Year 0, which Postgres has not (#421, ADR-0137), and the first day after it.
        "0000-02-29T00:00:00Z",
        "0000-12-31T23:59:59Z",
        "0001-01-01T00:00:00Z",
      ]) {
        expect([value, start!.test(value)]).toEqual([
          value,
          routeAccepts(value),
        ]);
        expect(end!.test(value)).toBe(start!.test(value));
      }
    },
  );
});
// example-domain:end

// ADR-0107 decision 2. Python's `\s`, `\d` and `\w` read Unicode, and JavaScript's do not, or
// read another set of it: Python calls U+001C a space and U+FEFF not one.
describe("patterns the contract run reads (#390 Q21)", () => {
  it("spells out every character class", () => {
    const patterns = [...walk(spec)]
      .map((schema) => schema.pattern)
      .filter((pattern) => typeof pattern === "string");
    expect(patterns.length).toBeGreaterThan(0);
    expect(patterns.filter((pattern) => /\\[sSdDwWbB]/.test(pattern))).toEqual(
      [],
    );
  });

  // example-domain:start
  type SearchParameter = Parameter & { schema: Schema };
  const parameter = (route: string, name: string) =>
    (spec.paths[route]!.get!.parameters! as SearchParameter[]).find(
      (p) => p.name === name,
    )!.schema;
  const accepts =
    (schema: { safeParse: (value: unknown) => { success: boolean } }) =>
    (value: unknown) =>
      schema.safeParse(value).success;

  it.each([
    {
      name: "/metrics q",
      schema: parameter("/metrics", "q"),
      route: (text: string) => accepts(listMetricQueryDocSchema)({ q: text }),
    },
    {
      name: "/metrics filter.name",
      schema: parameter("/metrics", "filter").properties!.name!,
      route: (text: string) =>
        accepts(listMetricQueryDocSchema)({ filter: { name: text } }),
    },
    {
      name: "/metric-categories q",
      schema: parameter("/metric-categories", "q"),
      route: (text: string) => accepts(listCategoriesQuery)({ q: text }),
    },
    {
      name: "/metric-categories filter.name",
      schema: parameter("/metric-categories", "filter").properties!.name!,
      route: (text: string) =>
        accepts(listCategoriesQuery)({ filter: { name: text } }),
    },
    {
      name: "/metric-logs q",
      schema: parameter("/metric-logs", "q"),
      route: (text: string) =>
        accepts(listMetricLogsViaCursorSchema)({ query: { q: text } }),
    },
  ])("admits on $name exactly the searches the route accepts", (search) => {
    const pattern = new RegExp(search.schema.pattern!);
    const wrong: string[] = [];
    // Every BMP code point alone, and between two others, where a line break must not end
    // the match. A lone surrogate is kept: the routes accept one in a search.
    for (let c = 0; c <= 0xffff; c += 1) {
      const text = String.fromCharCode(c);
      if (pattern.test(text) !== search.route(text)) wrong.push(c.toString(16));
      if (!pattern.test(`${text}a${text}`)) wrong.push(`${c.toString(16)} a`);
    }
    expect(wrong).toEqual([]);
    expect(search.route("\n a \u2028")).toBe(true);
    expect(search.route("")).toBe(false);
  });
  // example-domain:end
});

// example-domain:start
// The routes refuse a control character anywhere, trim the text, then refuse it empty. The spec
// said only the first, so it allowed a name of spaces that the API answers with 400 (#544).
describe("names and units of nothing but blanks (#544)", () => {
  const { name, defaultUnit } = metricBody.shape;
  const fields = [
    ["CreateMetricRequest", "name", name],
    ["CreateMetricRequest", "defaultUnit", defaultUnit],
    ["UpdateMetricRequest", "name", name],
    ["UpdateMetricRequest", "defaultUnit", defaultUnit],
    ["CreateMetricCategoryRequest", "name", metricCategoryBody.shape.name],
    ["UpdateMetricCategoryRequest", "name", metricCategoryBody.shape.name],
  ] as const;

  it.each(fields)(
    "admits on %s.%s exactly the texts the route accepts",
    (request, field, route) => {
      const pattern = new RegExp(
        schemas[request]!.properties![field]!.pattern!,
      );
      const wrong: string[] = [];
      // Every BMP code point alone, inside text, at both ends of it, and among spaces. A lone
      // surrogate is left out: the route refuses it, and a pattern cannot.
      for (let c = 0; c <= 0xffff; c += 1) {
        if (c >= 0xd800 && c <= 0xdfff) continue;
        const ch = String.fromCharCode(c);
        for (const text of [ch, `a${ch}b`, `${ch}a${ch}`, ` ${ch} `]) {
          if (pattern.test(text) !== route.safeParse(text).success) {
            wrong.push(`${c.toString(16)}:${JSON.stringify(text)}`);
          }
        }
      }
      expect(wrong).toEqual([]);
    },
  );
});

// The routes refuse a filter they do not know. The spec allowed any (#543).
describe("the filters of the lists (#543)", () => {
  type FilterParameter = Parameter & { style?: string; schema: Schema };
  const routes: Record<string, z.ZodType> = {
    "/metrics": listMetricQueryDocSchema,
    "/metric-categories": listCategoriesQuery,
    "/metric-logs": listMetricLogsViaCursorSchema.shape.query,
    "/metric-settings": listMetricSettingsViaCursorSchema.shape.query,
  };
  const filters = Object.entries(spec.paths).flatMap(([route, methods]) =>
    Object.values(methods).flatMap(({ parameters = [] }) =>
      (parameters as FilterParameter[])
        .filter(({ style }) => style === "deepObject")
        .map(({ schema }) => ({ route, schema })),
    ),
  );

  it("covers every filter in the spec", () => {
    expect(filters.map(({ route }) => route).sort()).toEqual(
      Object.keys(routes).sort(),
    );
  });

  it.each(filters)(
    "names on $route the filters the route takes, and no other",
    ({ route, schema }) => {
      const query = z.toJSONSchema(routes[route]!, {
        io: "input",
        unrepresentable: "any",
      });
      const filter = query.properties!.filter as Schema;
      expect(Object.keys(schema.properties!).sort()).toEqual(
        Object.keys(filter.properties!).sort(),
      );
      expect(schema.additionalProperties).toBe(false);
      expect(
        routes[route]!.safeParse({ filter: { unknown: "1" } }).success,
      ).toBe(false);
    },
  );
});
// example-domain:end

describe("the contract hook's rewrites on the #371 operations", () => {
  // example-domain:start
  it("names a rule (ADR-0107) in each rewrite the spec states only in prose", () => {
    for (const helper of [
      "_normalize_range",
      "_normalize_last",
      "_force_valid_tz",
      "_order_settings_dates",
    ]) {
      const body = HOOK.split(`def ${helper}(`)[1]!.split("\ndef ")[0]!;
      expect(body).toContain("ADR-0107, #371");
    }
  });

  // #391 Q42: judged by the stored flag, which no schema can read.
  it("names ADR-0133 where a settings value is sent with the flag it fits", () => {
    const body = HOOK.split("def _pair_settings_flags(")[1]!.split(
      "\ndef ",
    )[0]!;
    expect(body).toContain("ADR-0107, ADR-0133");

    const { description } = schemas.UpdateMetricSettingsRequest!;
    expect(description).toContain("the stored one decides");
    expect(description).toContain("refused with 400");
  });

  // #550 L43: judged by the stored goal, which no schema can read.
  it("names ADR-0159 where a goal that is on is the one marked", () => {
    expect(HOOK).toMatch(
      /ADR-0107,\s+# ADR-0159[\s\S]{0,400}\{"id": GOAL_SETTINGS_ID\}/,
    );
    const { description } = spec.paths["/metric-settings/{id}/achieve"]!.patch!;
    expect(description).toContain("Refused with 400");
  });

  // #423 K27: judged by the stored metric, which no schema can read.
  it("names ADR-0138 where a settings update is sent with its own metric", () => {
    expect(HOOK).toMatch(
      /ADR-0107, ADR-0138[\s\S]{0,160}body\["metricId"\] = PRIMARY_METRIC_ID/,
    );
    expect(
      JSON.stringify(schemas.UpdateMetricSettingsRequest!.anyOf),
    ).toContain("any other is refused with 400");
  });
  // example-domain:end

  it("no longer rewrites what the spec now refuses itself", () => {
    expect(HOOK).not.toContain('body.pop("password"');
    expect(HOOK).not.toContain('body.pop("email"');
    // example-domain:start
    expect(HOOK).not.toContain("_normalize_dashboard_limit");
    expect(HOOK).not.toContain('"timeFrameEnabled": False');
    // example-domain:end
  });
});
