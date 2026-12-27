import { describe, it, expect } from "@jest/globals";
import { withTestEnv } from "../../helpers/env-test-utils.js";
import { getEnv, maskEnvValue } from "@/config/envManager.js";

/**
 * #241, ADR-0149. Traces and metrics are off until they have an address. A setting that would
 * send them nowhere, or send a login along, stops the start, and no message repeats the value.
 */
const ENDPOINT = "OTEL_EXPORTER_OTLP_ENDPOINT";
const HEADERS = "OTEL_EXPORTER_OTLP_HEADERS";
const RATE = "OTEL_TRACES_SAMPLER_ARG";
type Setting = typeof ENDPOINT | typeof HEADERS | typeof RATE;

const read = <K extends Setting>(
  key: K,
  overrides: Record<string, string | undefined>,
) => withTestEnv(() => getEnv(key), { overrides });

/** The messages a refused start gives, by variable. */
const refusals = async (
  overrides: Record<string, string>,
): Promise<{ path: string; message: string }[]> => {
  try {
    await withTestEnv(() => undefined, { overrides });
  } catch (error) {
    return (
      error as { issues: { path: string[]; message: string }[] }
    ).issues.map(({ path, message }) => ({ path: path.join("."), message }));
  }
  return [];
};

describe("the telemetry settings (#241, ADR-0149)", () => {
  it.each([
    ["unset", undefined, undefined],
    ["blank", "", undefined],
    ["spaces", "  ", undefined],
    ["local", "http://localhost:4318", "http://localhost:4318"],
    ["a path", "https://otlp.example/otlp/", "https://otlp.example/otlp"],
  ])("reads an address that is %s", async (_label, value, expected) => {
    await expect(read(ENDPOINT, { [ENDPOINT]: value })).resolves.toBe(expected);
  });

  it.each([
    ["no address", "S3cret-not-a-url"],
    ["another scheme", "ftp://S3cret.example"],
    ["a login", "https://S3cret:pw@otlp.example"],
    ["a query string", "https://otlp.example/?token=S3cret"],
    ["one signal's own path", "https://S3cret.example/v1/traces"],
  ])("refuses an address with %s, without repeating it", async (_l, value) => {
    const issues = await refusals({ [ENDPOINT]: value });

    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toBe(ENDPOINT);
    expect(issues[0]!.message).toMatch(new RegExp(`^${ENDPOINT} must `));
    expect(issues[0]!.message).not.toContain("S3cret");
  });

  it.each([
    ["unset", undefined, undefined],
    ["blank", " ", undefined],
    [
      "one, percent-encoded",
      "Authorization=Basic%20dXNlcjprZXk=",
      { Authorization: "Basic dXNlcjprZXk=" },
    ],
    ["several", "a=1, b=2", { a: "1", b: "2" }],
  ])("reads headers that are %s", async (_label, value, expected) => {
    await expect(read(HEADERS, { [HEADERS]: value })).resolves.toEqual(
      expected,
    );
  });

  it.each([
    ["no name", "=S3cret"],
    ["no value", "S3cret"],
    ["a space in the name", "S3cret name=1"],
    ["broken percent-encoding", "a=S3cret%zz"],
    ["a line break", "a=S3cret%0d%0ab: 1"],
  ])("refuses headers with %s, without repeating them", async (_l, value) => {
    const issues = await refusals({ [HEADERS]: value });

    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toBe(HEADERS);
    expect(issues[0]!.message).not.toContain("S3cret");
  });

  it("masks the headers, which hold the backend's credential", () => {
    expect(maskEnvValue(HEADERS, "Authorization=Basic x")).toBe(
      "***REDACTED***",
    );
  });

  it.each([
    [undefined, 1],
    ["", 1],
    ["0", 0],
    ["0.25", 0.25],
    ["1", 1],
  ])("reads a share of %s as %s", async (value, expected) => {
    await expect(read(RATE, { [RATE]: value })).resolves.toBe(expected);
  });

  it.each(["1.5", "-1", "0.5abc", "all"])(
    "refuses a share of %s",
    async (value) => {
      const issues = await refusals({ [RATE]: value });
      expect(issues.map(({ path }) => path)).toEqual([RATE]);
    },
  );

  it("refuses Sentry's tracing beside it: one system traces", async () => {
    const both = {
      [ENDPOINT]: "http://localhost:4318",
      SENTRY_TRACES_SAMPLE_RATE: "0.1",
    };
    const issues = await refusals(both);
    expect(issues.map(({ path }) => path)).toEqual([
      "SENTRY_TRACES_SAMPLE_RATE",
    ]);

    await expect(refusals({ ...both, [ENDPOINT]: "" })).resolves.toEqual([]);
    await expect(
      refusals({ ...both, SENTRY_TRACES_SAMPLE_RATE: "0" }),
    ).resolves.toEqual([]);
  });
});
