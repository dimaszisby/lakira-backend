import { describe, expect, it, jest } from "@jest/globals";

type Handle = typeof import("@/telemetry/handle.js");

/** The module keeps the process's state, so each test loads its own. */
const load = async (): Promise<Handle> => {
  let handle: Handle | undefined;
  await jest.isolateModulesAsync(async () => {
    handle = await import("@/telemetry/handle.js");
  });
  return handle!;
};

describe("telemetry's handle (#241, ADR-0149)", () => {
  it("flushes nothing, at once, when telemetry is off", async () => {
    const { flushTelemetry, isTelemetryRunning } = await load();
    expect(isTelemetryRunning()).toBe(false);
    await expect(flushTelemetry(60_000)).resolves.toBeUndefined();
  });

  it.each([
    ["answers", () => Promise.resolve()],
    ["fails", () => Promise.reject(new Error("collector down"))],
  ])("resolves before its limit when the collector %s", async (_l, flush) => {
    const { flushTelemetry, isTelemetryRunning, setTelemetryRunning } =
      await load();
    const spy = jest.fn(flush);
    setTelemetryRunning(spy);
    expect(isTelemetryRunning()).toBe(true);
    await expect(flushTelemetry(60_000)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("gives up at its limit when the collector never answers", async () => {
    const { flushTelemetry, setTelemetryRunning } = await load();
    setTelemetryRunning(() => new Promise(() => undefined));
    await expect(flushTelemetry(20)).resolves.toBeUndefined();
  });

  it("warns of a missing preload only when there is an address", async () => {
    const { markPreloaded, warnWhenTelemetryIsNotLoaded } = await load();
    const warn = jest.fn<(message: string) => void>();
    const set = { OTEL_EXPORTER_OTLP_ENDPOINT: "http://S3cret.example" };

    warnWhenTelemetryIsNotLoaded(
      { OTEL_EXPORTER_OTLP_ENDPOINT: undefined },
      warn,
    );
    expect(warn).not.toHaveBeenCalled();
    warnWhenTelemetryIsNotLoaded(set, warn);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("--import ./dist/instrument.js");
    expect(warn.mock.calls[0]![0]).not.toContain("S3cret");

    markPreloaded();
    warnWhenTelemetryIsNotLoaded(set, warn);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
