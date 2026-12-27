import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { createExportHealth } from "@/telemetry/export-health.js";
import logger from "@/utils/logger.js";

/** #241, ADR-0149: a collector that is down is said once, and so is its return. */
const OK = { code: 0 };
const failed = (error?: Error) => ({ code: 1, error });

describe("createExportHealth (#241)", () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    const note = (level: string) => (message: unknown) => {
      lines.push(`${level} ${String(message)}`);
      return logger;
    };
    jest.spyOn(logger, "warn").mockImplementation(note("warn") as never);
    jest.spyOn(logger, "info").mockImplementation(note("info") as never);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("says nothing while data is taken", () => {
    const report = createExportHealth();
    report("traces", OK);
    report("metrics", OK);
    expect(lines).toEqual([]);
  });

  it("warns once for an outage of both signals, and says once that it ended", () => {
    const report = createExportHealth();
    const down = Object.assign(new Error("connect 203.0.113.9:4318"), {
      code: "ECONNREFUSED",
    });
    report("traces", failed(down));
    report("metrics", failed(down));
    report("traces", failed(down));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("not taking data (ECONNREFUSED)");
    expect(lines[0]).not.toContain("203.0.113.9");

    report("traces", OK);
    // Metrics still fail.
    expect(lines).toHaveLength(1);
    report("metrics", OK);
    report("metrics", OK);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(
      "info [TELEMETRY] The collector is taking data again.",
    );

    report("metrics", failed(down));
    expect(lines).toHaveLength(3);
  });

  it.each([
    ["an HTTP status", Object.assign(new Error("x"), { code: 401 }), "401"],
    ["an error with no code", new RangeError("S3cret"), "RangeError"],
    ["no error at all", undefined, "unknown"],
  ])("names the reason from %s", (_label, error, reason) => {
    createExportHealth()("metrics", failed(error));
    expect(lines[0]).toContain(`not taking data (${reason})`);
    expect(lines[0]).not.toContain("S3cret");
  });
});
