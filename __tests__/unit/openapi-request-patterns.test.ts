import fs from "fs";
import path from "path";
import { zEmail } from "@/constants/zod/zod-rules.js";
import { EMAIL_RULE } from "@/shared/constants/credential-rules.js";
import { APP_SHORT_NAME } from "@/config/app-name.js";
import { RefreshTokenCrypto } from "@/features/shared/auth/infrastructure/providers/RefreshTokenCrypto.js";

/**
 * Issue #364. What a request schema in the spec admits, the API accepts. Two request patterns
 * did not hold to that, and the contract gate's over-broad exception hid it:
 *
 * - the email pattern allowed `%`, which zod's email check refuses, so `POST
 *   /auth/forgot-password` answered 400 to an address the spec admitted;
 * - the refresh cookie was any string, so the generator sent a Cookie header Node's parser
 *   refused with 400 "Malformed HTTP request".
 *
 * This reads the committed spec, which `docs:openapi:check` keeps equal to what the generator
 * writes.
 */
type Schema = {
  pattern?: string;
  format?: string;
  properties?: Record<string, Schema>;
};
type Operation = {
  parameters?: {
    name: string;
    in: string;
    required?: boolean;
    schema?: Schema;
  }[];
  requestBody?: {
    content: Record<string, { schema: Schema & { $ref?: string } }>;
  };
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

/** The request body schema of an operation, its $ref followed. */
const bodyOf = (route: string): Schema => {
  const json =
    spec.paths[route]!.post!.requestBody!.content["application/json"]!.schema;
  return json.$ref
    ? spec.components.schemas[json.$ref.split("/").pop()!]!
    : json;
};

describe("request patterns in the OpenAPI spec (#364)", () => {
  it("gives every request email the pattern zEmail checks, so it admits nothing zEmail refuses", () => {
    // Every request body the spec names, each email field in it (review L4).
    const requestEmails = Object.entries(spec.components.schemas)
      .filter(([name]) => name.endsWith("Request"))
      .flatMap(([name, schema]) =>
        Object.entries(schema.properties ?? {})
          .filter(([, field]) => field.format === "email")
          .map(([field, value]) => ({ at: `${name}.${field}`, value })),
      );
    expect(requestEmails.length).toBeGreaterThanOrEqual(5);
    for (const { at, value } of requestEmails) {
      expect({ at, pattern: value.pattern }).toEqual({
        at,
        pattern: EMAIL_RULE.pattern,
      });
    }
    expect(bodyOf("/auth/forgot-password").properties!.email!.pattern).toBe(
      EMAIL_RULE.pattern,
    );

    const re = new RegExp(EMAIL_RULE.pattern);
    for (const address of [
      "3UCteAovth0J%Q@A.COM",
      "a%b@example.com",
      "jane@example.com",
      "jane.doe+tag@example.co.uk",
      `${"a".repeat(65)}@example.com`,
      "jane@example-.com",
      `jane@${"b".repeat(64)}.com`,
    ]) {
      expect({ address, spec: re.test(address) }).toEqual({
        address,
        spec: zEmail.safeParse(address).success,
      });
    }
  });

  it("gives the refresh cookie the shape login sets, on both routes that read it", () => {
    const name = `${APP_SHORT_NAME}_refresh`;
    const patterns = new Set<string | undefined>();
    for (const [route, required] of [
      ["/auth/refresh", true],
      ["/auth/logout", false],
    ] as const) {
      const cookie = spec.paths[route]!.post!.parameters!.find(
        (param) => param.in === "cookie",
      );
      expect({
        route,
        name: cookie?.name,
        required: cookie?.required ?? false,
      }).toEqual({
        route,
        name,
        required,
      });
      patterns.add(cookie?.schema?.pattern);
    }
    expect([...patterns]).toEqual(["^[A-Za-z0-9_-]{86}$"]);

    // The real generator, so a change to its length breaks this (review M1).
    const issued = new RefreshTokenCrypto().generate();
    expect(issued).toMatch(new RegExp([...patterns][0]!));
  });
});
