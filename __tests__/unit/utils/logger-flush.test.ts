import { spawn } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";

/**
 * `flushLogs` in a process of its own: what it guards is the way out, a line written just before
 * `process.exit`, and a line written while the exit waits on something else.
 */
const ROOT = path.resolve(__dirname, "../../..");

/** When the parent starts reading the child's log. */
type Reader = "at once" | "once it is all written" | "only after the exit";

/** Says on stderr that every line is written, for a reader that waits for it. */
const WRITTEN = 'process.stderr.write("written\\n");';
const MANY = 5_000;
const LOG_MANY = `for (let i = 0; i < ${MANY}; i += 1) logger.info("line " + i + " " + "x".repeat(200));`;

const run = async (body: string, reader: Reader = "at once") => {
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `const { default: logger, flushLogs } = await import("./src/utils/logger.ts");\n${body}`,
    ],
    {
      cwd: ROOT,
      env: { NODE_ENV: "test", LOG_LEVEL: "info" },
      // A child that never exits fails its test, rather than keeping Jest from ending.
      timeout: 20_000,
      killSignal: "SIGKILL",
    },
  );
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  const read = () =>
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
  if (reader === "at once") read();
  child.stderr.on("data", (chunk: Buffer) => {
    err.push(chunk);
    // Late enough that a child that does not wait has already exited.
    if (reader === "once it is all written") setTimeout(read, 500);
  });
  child.on("exit", () => {
    if (reader === "only after the exit") read();
  });
  const code = await new Promise((resolve) => child.on("close", resolve));
  return {
    code,
    lines: Buffer.concat(out).toString().split("\n").filter(Boolean),
    stderr: Buffer.concat(err).toString(),
  };
};

describe("flushLogs", () => {
  // #463 G60: the flush closed the logger, and the next line ended the process with code 7
  // before Sentry's report, which it was waiting for, was sent.
  it("leaves the logger usable for a line written while the exit waits", async () => {
    const { code, lines, stderr } = await run(`
      logger.info("before the flush");
      await flushLogs();
      logger.warn("after the flush");
      await flushLogs();
      process.exit(0);
    `);

    expect(stderr).toBe("");
    expect(
      lines.map((line) => (JSON.parse(line) as { message: string }).message),
    ).toEqual(["before the flush", "after the flush"]);
    expect(code).toBe(0);
  }, 30_000);

  it("waits until a slow reader has every line", async () => {
    const { code, lines } = await run(
      `${LOG_MANY} ${WRITTEN} await flushLogs(15_000); process.exit(0);`,
      "once it is all written",
    );

    expect(lines).toHaveLength(MANY);
    expect(code).toBe(0);
  }, 30_000);

  it("gives up on a reader that never reads", async () => {
    const { code } = await run(
      `${LOG_MANY} await flushLogs(200); process.exit(0);`,
      "only after the exit",
    );

    expect(code).toBe(0);
  }, 30_000);
});
