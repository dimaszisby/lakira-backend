import fs from "fs";
import path from "path";

/**
 * #370 (Z22) — the required `contract_local` job runs Schemathesis on the `gate`
 * profile, which fuzzes with a fixed seed. On `quick`, the runner's default, it ran the
 * spec's examples only, and a body the spec admits but the API refuses passed the
 * merge gate. This reads the workflow and `package.json` as text; the repo has no YAML
 * parser.
 */
const ROOT = path.resolve(__dirname, "../..");
const WORKFLOW = path.join(ROOT, ".github/workflows/backend-ci.yml");
const GATE_SCRIPT = "test:contract:schemathesis:local:gate";
const GATE = `npm run ${GATE_SCRIPT}`;

/** The lines of one top-level job: from `  <name>:` to the next job or the file's end. */
const jobBlock = (name: string): string[] => {
  const lines = fs.readFileSync(WORKFLOW, "utf-8").split("\n");
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}[A-Za-z0-9_-]+:\s*$/.test(line));
  return end === -1 ? rest : rest.slice(0, end);
};

/** A job's steps, each the lines from its `- ` item to the next. */
const steps = (lines: string[]): string[][] =>
  lines.reduce<string[][]>((acc, line) => {
    if (/^ {6}- /.test(line)) acc.push([line]);
    else if (acc.length) acc[acc.length - 1].push(line);
    return acc;
  }, []);

/**
 * Each command that runs Schemathesis, from a `run:` line or a line of a `run: |`
 * block: through an npm script, the runner itself, or the CLI.
 */
const RUNS_SCHEMATHESIS =
  /contract:schemathesis|contract:local|run-local\.js|run-contract-local|schemathesis run|-m schemathesis/;
const schemathesisCommands = (lines: string[]) =>
  lines
    .map((line) => line.trim())
    .filter((line) => !line.startsWith("#"))
    .map((line) => line.replace(/^(- )?run:\s*/, ""))
    .filter((line) => RUNS_SCHEMATHESIS.test(line));

describe("contract_local runs the gate profile (#370)", () => {
  it("finds the contract_local job", () => {
    expect(jobBlock("contract_local").length).toBeGreaterThan(0);
  });

  // A second Schemathesis command in this job, a fuller profile say, fails here on
  // purpose: the required check should run one profile, and this is where it is named.
  it("runs Schemathesis once, on the gate profile", () => {
    expect(schemathesisCommands(jobBlock("contract_local"))).toEqual([GATE]);
  });

  it("lets the gate step fail the job", () => {
    const gateStep = steps(jobBlock("contract_local")).find((step) =>
      step.some((line) => line.includes(GATE)),
    );
    expect(gateStep).toBeDefined();
    const keys = gateStep!.map((line) => line.trim());
    expect(
      keys.filter((line) => /^(- )?continue-on-error:/.test(line)),
    ).toEqual([]);
    expect(keys.filter((line) => /^(- )?if:/.test(line))).toEqual([]);
  });

  // The script's name is not its profile: run-local.js falls back to `quick`, with a
  // warning only, on a profile it does not know.
  it("names the gate profile in the script the job runs", () => {
    const scripts = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"),
    ).scripts as Record<string, string>;
    expect(scripts[GATE_SCRIPT]).toMatch(
      /^SCHEMATHESIS_LOCAL_PROFILE=gate npm run test:contract:schemathesis:local$/,
    );
  });
});
