import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

/**
 * #426, the rest of #372. The unit scripts ran `--maxWorkers=75%`, which counts CPUs and
 * nothing else, and the kernel of a small Docker VM killed the workers it could not hold.
 * The config now counts memory too. Each case loads the script in a child process, since
 * Jest runs its tests as CommonJS.
 */
const ROOT = path.resolve(__dirname, "../..");
const GB = 1024 ** 3;

const evaluate = <T>(script: string): T => {
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    { cwd: ROOT, encoding: "utf-8", env: {} },
  );
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout) as T;
};

type Machine = {
  cpus: number;
  /** The container's limit; 0 with none. */
  limit: number;
  /** What Node says this process may still take. */
  available: number;
  /** What the machine has free, whatever the container's limit. */
  free: number;
};

describe("the number of Jest workers", () => {
  it("is three quarters of the CPUs, or what the memory holds when that is less", () => {
    const machines: [string, Machine, number][] = [
      [
        "a CI runner",
        { cpus: 4, limit: 0, available: 14 * GB, free: 14 * GB },
        3,
      ],
      [
        "a laptop, whose free memory leaves out what it can reclaim",
        { cpus: 16, limit: 0, available: 13 * GB, free: 1 * GB },
        12,
      ],
      [
        "a Docker VM with many CPUs and 6 GB",
        { cpus: 16, limit: 0, available: 5.5 * GB, free: 5.5 * GB },
        5,
      ],
      [
        "a container held to 2 GB, whose cache counts as used",
        { cpus: 4, limit: 2 * GB, available: 0.2 * GB, free: 5 * GB },
        2,
      ],
      [
        "a container whose machine has less left than its limit",
        { cpus: 8, limit: 6 * GB, available: 5 * GB, free: 3.5 * GB },
        3,
      ],
      [
        "a limit nobody set, given as a huge number",
        { cpus: 4, limit: 2 ** 63, available: 2 ** 63, free: 14 * GB },
        3,
      ],
      [
        "almost no memory",
        { cpus: 4, limit: 0, available: 0.3 * GB, free: 0.3 * GB },
        1,
      ],
      ["one CPU", { cpus: 1, limit: 0, available: 14 * GB, free: 14 * GB }, 1],
    ];

    const counts = evaluate<number[]>(
      `const { jestWorkers } = await import("./scripts/jest-workers.mjs");
       process.stdout.write(JSON.stringify(${JSON.stringify(machines.map(([, machine]) => machine))}.map((machine) => jestWorkers(machine))));`,
    );

    expect(machines.map(([name], i) => [name, counts[i]])).toEqual(
      machines.map(([name, , workers]) => [name, workers]),
    );
  });

  it("is set by the Jest config, from this machine", () => {
    const { maxWorkers, cpus } = evaluate<{ maxWorkers: number; cpus: number }>(
      `const { default: config } = await import("./jest.config.mjs");
       const { availableParallelism } = await import("node:os");
       process.stdout.write(JSON.stringify({ maxWorkers: config.maxWorkers, cpus: availableParallelism() }));`,
    );

    expect(Number.isInteger(maxWorkers)).toBe(true);
    expect(maxWorkers).toBeGreaterThanOrEqual(1);
    expect(maxWorkers).toBeLessThanOrEqual(Math.max(1, cpus * 0.75));
  });

  // The flag wins over the config, so a script that passes it counts CPUs alone again.
  it("is passed by no npm script", () => {
    const { scripts } = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"),
    ) as { scripts: Record<string, string> };

    expect(
      Object.entries(scripts).filter(([, command]) =>
        /--maxWorkers|\s-w\b/.test(command),
      ),
    ).toEqual([]);
  });
});
