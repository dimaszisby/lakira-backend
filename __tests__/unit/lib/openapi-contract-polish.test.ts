import { describe, it, expect } from "@jest/globals";
import { getOpenApiDocumentation } from "@/lib/openapi/openapi-docs.js";
import { envelopeStatus } from "@/shared/utils/error-envelope.js";
import { loadEnvOrExit } from "@/config/envManager.js";
import { withTestEnv } from "../../helpers/env-test-utils.js";

// Kit openapi-contract-polish (B-47, audit S14): the probes, the error
// envelope's status, and the 413 and 415 every body can trigger.
const METHODS = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "trace",
] as const;

type Operation = {
  tags?: string[];
  security?: unknown[];
  requestBody?: unknown;
  responses: Record<string, unknown>;
};

const operations = () => {
  const document = getOpenApiDocumentation();
  const paths = (document.paths ?? {}) as Record<
    string,
    Partial<Record<(typeof METHODS)[number], Operation>>
  >;
  return Object.entries(paths).flatMap(([route, item]) =>
    METHODS.flatMap((method) => {
      const operation = item[method];
      return operation
        ? [{ name: `${method.toUpperCase()} ${route}`, operation }]
        : [];
    }),
  );
};

const find = (name: string) => {
  const found = operations().find((o) => o.name === name);
  if (!found) throw new Error(`${name} is not in the spec`);
  return found.operation;
};

describe("OpenAPI: the probes (D-01)", () => {
  it.each(["GET /health", "GET /ready"])(
    "documents %s under Health, unauthenticated, with no 429",
    (name) => {
      const operation = find(name);
      expect(operation.tags).toEqual(["Health"]);
      expect(operation.security).toBeUndefined();
      expect(operation.responses["200"]).toBeDefined();
      expect(operation.responses["429"]).toBeUndefined();
    },
  );

  it("documents /ready's 503, the probe document outside the envelope", () => {
    expect(find("GET /ready").responses["503"]).toBeDefined();
  });

  // ADR-0141: with REDIS_REQUIRED=false a 200 can carry a failed Redis check.
  it("lets /ready's 200 say degraded, and its 503 say nothing else", () => {
    const statusOf = (code: string) =>
      (
        find("GET /ready").responses[code] as {
          content: {
            "application/json": {
              schema: { properties: { status: { enum: string[] } } };
            };
          };
        }
      ).content["application/json"].schema.properties.status.enum;

    expect(statusOf("200")).toEqual(["ok", "degraded"]);
    expect(statusOf("503")).toEqual(["degraded"]);
  });
});

describe("OpenAPI: the error envelope's status (D-02)", () => {
  it("is an enum in every error component, matching envelopeStatus", () => {
    const responses = getOpenApiDocumentation().components
      ?.responses as unknown as Record<
      string,
      {
        content: {
          "application/json": {
            schema: { properties: { status: { enum?: string[] } } };
          };
        };
      }
    >;
    const codes: Record<string, number> = {
      BadRequestError: 400,
      UnauthorizedError: 401,
      ForbiddenError: 403,
      NotFoundError: 404,
      ConflictError: 409,
      PayloadTooLargeError: 413,
      UnsupportedMediaTypeError: 415,
      TooManyRequestsError: 429,
      InternalServerError: 500,
    };
    // A 304 has no body, so no envelope.
    expect(
      Object.keys(responses)
        .filter((name) => name !== "NotModified")
        .sort(),
    ).toEqual(Object.keys(codes).sort());
    for (const [name, code] of Object.entries(codes)) {
      const status =
        responses[name].content["application/json"].schema.properties.status;
      expect({ name, enum: status.enum }).toEqual({
        name,
        enum: [envelopeStatus(code)],
      });
    }
  });

  it("is an enum in RateLimitError, the schema of a limiter's own 429", () => {
    const schema = (
      getOpenApiDocumentation().components?.schemas as Record<
        string,
        { properties: { status: { enum?: string[] } } }
      >
    ).RateLimitError;
    expect(schema.properties.status.enum).toEqual([envelopeStatus(429)]);
  });
});

// D-03 added 413 and 415 to the operations that take a body. express.json reads a
// body sent to any operation behind it, so #374 Z20 widened them to every operation
// but the probes, with the malformed-JSON 400, and added 500 everywhere (ADR-0118).
describe("OpenAPI: the shared pipeline's answers (D-03, #374 Z20)", () => {
  const behindParsers = () =>
    operations().filter(({ operation }) => !operation.tags?.includes("Health"));

  it.each(["400", "413", "415"])(
    "documents %s on every operation behind the body parser",
    (status) => {
      const all = behindParsers();
      expect(all.length).toBeGreaterThan(20);
      const missing = all
        .filter(({ operation }) => !operation.responses[status])
        .map(({ name }) => name);
      expect(missing).toEqual([]);
    },
  );

  it("documents them on an operation that declares no body", () => {
    const ping = find("GET /admin/_ping");
    expect(ping.requestBody).toBeUndefined();
    expect(ping.responses["400"]).toEqual({
      $ref: "#/components/responses/BadRequestError",
    });
    expect(ping.responses["413"]).toEqual({
      $ref: "#/components/responses/PayloadTooLargeError",
    });
    expect(ping.responses["415"]).toEqual({
      $ref: "#/components/responses/UnsupportedMediaTypeError",
    });
  });

  it("leaves the probes out of the parser's answers, as they run ahead of it", () => {
    for (const name of ["GET /health", "GET /ready"]) {
      const { responses } = find(name);
      expect([responses["400"], responses["413"], responses["415"]]).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    }
  });

  // #436 J25: Express answers a matching If-None-Match on any GET.
  it("documents 304 on every GET, the probes included, and on nothing else", () => {
    const names = (listed: boolean) =>
      operations()
        .filter(
          ({ operation }) => Boolean(operation.responses["304"]) === listed,
        )
        .map(({ name }) => name);
    expect(names(true).length).toBeGreaterThan(5);
    expect(names(true).filter((name) => !name.startsWith("GET "))).toEqual([]);
    expect(names(false).filter((name) => name.startsWith("GET "))).toEqual([]);
  });

  it("documents 500 on every operation, the probes included", () => {
    const missing = operations()
      .filter(({ operation }) => !operation.responses["500"])
      .map(({ name }) => name);
    expect(missing).toEqual([]);
  });

  it("keeps an operation's own text where it wrote one", () => {
    const login = find("POST /auth/login");
    expect(login.responses["413"]).toEqual({
      $ref: "#/components/responses/PayloadTooLargeError",
    });
    expect(find("POST /organizations/{id}/invites").responses["429"]).toEqual(
      expect.objectContaining({
        description: expect.stringContaining("RATE_LIMIT_INVITE_USER_MAX"),
      }),
    );
  });

  it("names the production HTTPS 403 once, in the document's description", () => {
    const { description } = getOpenApiDocumentation().info;
    expect(description).toContain("`403`");
    expect(description).toContain("HTTPS is required");
  });
});

// example-domain:start
describe("OpenAPI: GET /metrics/{id} says what a null relation means (#374 Z21)", () => {
  type Detail = {
    allOf: [unknown, { properties: Record<string, { anyOf: unknown[] }> }];
  };

  it("names include in each relation's null", () => {
    const detail = (
      getOpenApiDocumentation().components?.schemas as Record<string, Detail>
    ).MetricDetailResponse;
    for (const relation of ["category", "settings", "logs"]) {
      const branches = detail.allOf[1].properties[relation].anyOf as {
        type?: string;
        description?: string;
      }[];
      const nullText = branches
        .filter((branch) => branch.type === "null")
        .map((branch) => branch.description ?? "")
        .join(" ");
      expect({ relation, text: nullText }).toEqual({
        relation,
        text: expect.stringContaining("`include`"),
      });
    }
  });
});
// example-domain:end

// #549 (L22, L23). The integration tests fail on an answer the spec leaves out, and on
// nothing it lists too many of.
describe("OpenAPI: what an operation cannot answer", () => {
  it("lists no 409 on a read or on the login", () => {
    const listed = operations()
      .filter(({ name }) => /^GET |^POST \/auth\/login$/.test(name))
      .filter(({ operation }) => "409" in operation.responses)
      .map(({ name }) => name);
    expect(listed).toEqual([]);
  });

  it("shows a refresh cookie that lives as long as the default", async () => {
    const env = await withTestEnv(() => loadEnvOrExit(), {
      overrides: { REFRESH_TOKEN_TTL_DAYS: undefined },
    });
    const { headers } = getOpenApiDocumentation().components as unknown as {
      headers: { RefreshCookie: { example: string } };
    };
    expect(headers.RefreshCookie.example).toContain(
      `Max-Age=${env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60};`,
    );
  });
});

// example-domain:start
describe("OpenAPI: the tz parameter names no fixed default (#374 Z24)", () => {
  it.each(["GET /analytics/dashboard", "GET /analytics/metrics/{metricId}"])(
    "%s leaves the default to DEFAULT_TZ",
    (name) => {
      const operation = find(name) as Operation & {
        parameters: { name: string; description: string; schema: object }[];
      };
      const tz = operation.parameters.find((p) => p.name === "tz");
      expect(tz?.schema).not.toHaveProperty("default");
      expect(tz?.description).toContain("DEFAULT_TZ");
    },
  );
});
// example-domain:end
