import { afterAll, describe, expect, it } from "@jest/globals";
import os from "node:os";
import { startEntry, stopEntries } from "../../helpers/entry-process.js";

/**
 * #553. When the API could not start, `beforeAll` stopped there, and the worker it had started kept
 * its place at the queue: the next test file found another consumer, and failed too.
 */
const WAITS = "__tests__/unit/helpers/fixtures/waits.ts";

const start = (entry = WAITS) =>
  startEntry(entry, { cwd: os.tmpdir(), env: {}, preloads: [] });

describe("processes a test starts (#553)", () => {
  afterAll(stopEntries);

  it("stops each one still running, and waits until it is gone", async () => {
    const [one, two] = [start(), start()];
    await Promise.all([one.printed(/waiting/), two.printed(/waiting/)]);

    await stopEntries();

    expect([one.output(), two.output()]).toEqual([
      expect.stringContaining("stopped"),
      expect.stringContaining("stopped"),
    ]);
    // 7 is the fixture's own code: it was asked to stop, not killed.
    expect(await Promise.all([one.exited, two.exited])).toEqual([7, 7]);
  });

  it("has nothing to do for one that ended by itself, or was stopped before", async () => {
    const ended = start("no-such-file.ts");
    const stopped = start();
    await stopped.printed(/waiting/);
    expect(await ended.exited).toBe(1);
    expect((await stopped.stop()).code).toBe(7);

    await expect(stopEntries()).resolves.toBeUndefined();
  });
});
