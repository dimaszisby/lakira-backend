import { spawn } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");

const running = new Set<{ stop: () => Promise<unknown> }>();

/**
 * Stops each process that this test file started and that still runs. For `afterAll`, which runs
 * when `beforeAll` failed too: a worker left behind keeps its place at the queue, and the next
 * test file fails on it (#553). Give it 30 seconds: the app may take 25 to stop (ADR-0076).
 */
export const stopEntries = async (): Promise<void> => {
  await Promise.all([...running].map((entry) => entry.stop()));
};

/**
 * An entry file of the repository in a process of its own, from its source, with the preload
 * every start command has (ADR-0149). Only what `env` names reaches it.
 */
export const startEntry = (
  entry: string,
  {
    cwd,
    env,
    preloads = ["src/instrument.ts"],
  }: { cwd: string; env: Record<string, string>; preloads?: string[] },
) => {
  const child = spawn(
    process.execPath,
    [
      "--import",
      require.resolve("tsx"),
      ...preloads.flatMap((file) => ["--import", path.join(ROOT, file)]),
      path.join(ROOT, entry),
    ],
    {
      cwd,
      // A process that never exits fails its test, rather than keeping Jest from ending.
      timeout: 60_000,
      killSignal: "SIGKILL",
      env: { TSX_TSCONFIG_PATH: path.join(ROOT, "tsconfig.json"), ...env },
    },
  );
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
  }
  const exited = new Promise<number | null>((resolve) =>
    child.on("close", resolve),
  );
  const started = {
    output: () => output,
    exited,
    /** Asks it to stop, and gives its exit code and how long it took. */
    stop: async () => {
      const at = Date.now();
      child.kill("SIGTERM");
      return { code: await exited, ms: Date.now() - at };
    },
    /** Resolves with the match once the process has printed it. */
    printed: async (
      pattern: RegExp,
      ms = 20_000,
    ): Promise<RegExpMatchArray> => {
      const end = Date.now() + ms;
      for (;;) {
        const match = output.match(pattern);
        if (match) return match;
        if (Date.now() > end || child.exitCode !== null) {
          throw new Error(`${entry} did not print ${pattern}:\n${output}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
  };
  running.add(started);
  void exited.then(() => running.delete(started));
  return started;
};
