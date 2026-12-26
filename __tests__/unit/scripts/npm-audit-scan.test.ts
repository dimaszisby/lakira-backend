import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * #506. When `npm audit` could not reach the registry, the security delta read its error as
 * "no findings" and every check passed. An answer counts as a scan only when it holds what a
 * scan prints. The scripts are plain `.mjs`, which Jest here does not import, so each case
 * runs in a child process, as cors-methods-rule.test.ts does.
 */
const ROOT = path.resolve(__dirname, "../../..");
const CHECK = path.join(ROOT, "scripts/security/security-delta-check.mjs");

const CLEAN = {
  auditReportVersion: 2,
  vulnerabilities: {},
  metadata: { vulnerabilities: { total: 0 }, dependencies: { total: 899 } },
};
const WITH_FINDING = {
  ...CLEAN,
  vulnerabilities: { left: { name: "left", severity: "critical", via: [] } },
};
const NO_REGISTRY = {
  message: "request to http://127.0.0.1:9/ failed, reason: ECONNREFUSED",
  error: { summary: "", detail: "" },
};

const runModule = <T>(body: string, input: unknown): T => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const scan = await import("./scripts/security/npm-audit-scan.mjs"); const input = JSON.parse(process.argv[1]); ${body}`,
      JSON.stringify(input),
    ],
    { cwd: ROOT, encoding: "utf-8" },
  );
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout) as T;
};

describe("which npm audit answers are a scan", () => {
  const reasons = (answers: unknown[]) =>
    runModule<(string | null)[]>(
      "process.stdout.write(JSON.stringify(input.map(scan.whyNotAScan)));",
      answers,
    );

  it("takes a clean answer and one with findings", () => {
    expect(reasons([CLEAN, WITH_FINDING])).toEqual([null, null]);
  });

  it("refuses an answer that holds an error, and says which", () => {
    expect(
      reasons([
        NO_REGISTRY,
        { error: { code: "ENOLOCK", summary: "This command needs a lock" } },
        { error: { code: "EAUDIT", summary: "", detail: "" } },
        { ...CLEAN, error: {} },
      ]),
    ).toEqual([
      NO_REGISTRY.message,
      "This command needs a lock",
      "EAUDIT",
      "npm reported an error",
    ]);
  });

  it("refuses an answer that is missing a part of a scan, or is no JSON object", () => {
    const { metadata, vulnerabilities, ...rest } = CLEAN;
    expect(
      reasons([
        { ...rest, vulnerabilities },
        { ...rest, metadata },
        { ...CLEAN, vulnerabilities: [] },
        {},
        [],
        "ok",
        null,
      ]),
    ).toEqual([
      "npm's answer has no `metadata`",
      "npm's answer has no `vulnerabilities`",
      "npm's answer has no `vulnerabilities`",
      "npm's answer has no `metadata`",
      "npm printed no JSON object",
      "npm printed no JSON object",
      "npm printed no JSON object",
    ]);
  });
});

describe("trying again", () => {
  type Outcome = { failure: string | null; asked: number; waits: number };
  const tries = (answers: unknown[]) =>
    runModule<Outcome>(
      `let asked = 0; let waits = 0;
       const { failure } = await scan.scanWithRetries({
         ask: () => input[asked++], wait: async () => { waits += 1; },
       });
       process.stdout.write(JSON.stringify({ failure, asked, waits }));`,
      answers,
    );

  it("asks once when the first answer is a scan", () => {
    expect(tries([CLEAN, CLEAN])).toEqual({
      failure: null,
      asked: 1,
      waits: 0,
    });
  });

  it("uses a later answer when an earlier one was no scan", () => {
    expect(tries([NO_REGISTRY, {}, CLEAN])).toEqual({
      failure: null,
      asked: 3,
      waits: 2,
    });
  });

  it("stops after three, with the last reason", () => {
    expect(tries([{}, {}, NO_REGISTRY, CLEAN])).toEqual({
      failure: NO_REGISTRY.message,
      asked: 3,
      waits: 2,
    });
  });
});

describe("the security delta check", () => {
  let dir: string;
  const at = (name: string) => path.join(dir, name);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "npm-audit-scan-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Runs the whole check with an `npm` that prints each answer in turn. */
  const check = (answers: unknown[]) => {
    answers.forEach((answer, i) =>
      fs.writeFileSync(at(`answer-${i + 1}`), JSON.stringify(answer)),
    );
    // Exits 1 whatever it prints: npm does so for a finding as well as for an error.
    fs.writeFileSync(
      at("npm"),
      `#!/bin/sh
echo "$@" >> "${at("calls")}"
cat "${dir}/answer-$(wc -l < "${at("calls")}" | tr -d ' ')"
exit 1
`,
      { mode: 0o755 },
    );
    const result = spawnSync(
      process.execPath,
      [CHECK, "--output", at("report.json"), "--audit-raw", at("raw.json")],
      {
        cwd: ROOT,
        encoding: "utf-8",
        env: { PATH: `${dir}:/usr/bin:/bin` },
      },
    );
    return {
      status: result.status,
      stderr: result.stderr,
      calls: fs.readFileSync(at("calls"), "utf-8").trim().split("\n"),
    };
  };
  const readJson = (name: string) =>
    JSON.parse(fs.readFileSync(at(name), "utf-8"));

  it("fails when no try gave a scan, and leaves no earlier result behind", () => {
    fs.writeFileSync(at("report.json"), "{}");
    fs.writeFileSync(at("security-gate-result.json"), '{"passed":true}');

    const { status, stderr, calls } = check([
      NO_REGISTRY,
      NO_REGISTRY,
      NO_REGISTRY,
    ]);

    expect(status).toBe(1);
    expect(stderr).toContain("The dependency scan did not run");
    expect(stderr).toContain(NO_REGISTRY.message);
    expect(calls).toHaveLength(3);
    expect(fs.existsSync(at("report.json"))).toBe(false);
    expect(fs.existsSync(at("security-gate-result.json"))).toBe(false);
    // npm's own answer stays, as the evidence.
    expect(readJson("raw.json")).toEqual(NO_REGISTRY);
  }, 30_000);

  it("reports the findings of a scan, and asks npm to go online", () => {
    const { status, calls } = check([WITH_FINDING]);

    expect(status).toBe(0);
    // Offline, npm skips the request and prints a clean answer.
    expect(calls).toEqual(["audit --production --json --offline=false"]);
    const report = readJson("report.json");
    expect(report.summary.severityCounts.critical).toBe(1);
    expect(report.checks.npmAudit.vulnerabilitiesCount).toBe(1);
  }, 30_000);

  it("keeps a severity it does not know, instead of calling it low", () => {
    check([
      {
        ...CLEAN,
        vulnerabilities: { left: { severity: "Severe" }, right: {} },
      },
    ]);

    const severities = readJson("report.json")
      .findings.filter((f: { id: string }) => f.id.startsWith("AUTO-NPM-"))
      .map((f: { severity: string }) => f.severity);
    expect(severities).toEqual(["severe", "unknown"]);
  }, 30_000);
});
