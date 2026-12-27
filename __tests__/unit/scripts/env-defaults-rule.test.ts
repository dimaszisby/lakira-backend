import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

/**
 * #510, finding SEC-20261226-011. The rule on DISABLE_RATE_LIMITING searched the text of
 * zodEnv.ts for a default of "false", ran on into the settings after it, and so passed whatever
 * the default was. It now loads the settings and reads the default they give. Each case runs
 * the whole check on a copy of `src`, with one text of the settings replaced.
 */
const ROOT = path.resolve(__dirname, "../../..");
const CHECK = path.join(ROOT, "scripts/security/security-delta-check.mjs");

const NO_ADVISORIES = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {},
  metadata: { vulnerabilities: { total: 0 }, dependencies: { total: 1 } },
});

describe("what the security delta says of the settings' defaults (#510)", () => {
  let copy: string;
  const at = (name: string) => path.join(copy, name);

  beforeEach(() => {
    // Inside the repository, so that the copy finds node_modules.
    fs.mkdirSync(path.join(ROOT, "tmp"), { recursive: true });
    copy = fs.mkdtempSync(path.join(ROOT, "tmp/env-defaults-"));
    fs.cpSync(path.join(ROOT, "src"), at("src"), { recursive: true });
    fs.writeFileSync(at("npm"), `#!/bin/sh\necho '${NO_ADVISORIES}'\n`, {
      mode: 0o755,
    });
  });

  afterEach(() => {
    fs.rmSync(copy, { recursive: true, force: true });
  });

  /** The findings about the settings, each with its severity. */
  const findings = (): string[] => {
    const result = spawnSync(process.execPath, [CHECK], {
      cwd: copy,
      encoding: "utf-8",
      env: {
        PATH: `${copy}:/usr/bin:/bin`,
        // What is set where the check runs says nothing about a default.
        DISABLE_RATE_LIMITING: "true",
        SWAGGER_REQUIRE_AUTH: "false",
      },
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const report = JSON.parse(
      fs.readFileSync(at("tmp/security/security-delta-report.json"), "utf-8"),
    ) as { findings: { id: string; severity: string }[] };
    return report.findings.map(({ id, severity }) => `${id} ${severity}`);
  };

  const replace = (from: RegExp, to: string) => {
    const schema = at("src/config/zodEnv.ts");
    const text = fs.readFileSync(schema, "utf-8");
    const changed = text.replace(from, to);
    expect(changed).not.toBe(text);
    fs.writeFileSync(schema, changed);
  };

  it("is nothing for today's settings, whatever is set where it runs", () => {
    expect(findings()).toEqual([]);
  }, 30_000);

  // A high finding fails the gate.
  it.each([
    [
      "rate limiting off by default",
      /(DISABLE_RATE_LIMITING: z[^,]*?\.prefault\()"false"/,
      '$1"true"',
      "AUTO-CFG-RATE-LIMIT-001 high",
    ],
    // The default's text is the same, so only a rule that loads the settings sees it.
    [
      "a rate limiting switch read the wrong way round",
      /(DISABLE_RATE_LIMITING: z[^,]*?val) === "true"/,
      '$1 !== "true"',
      "AUTO-CFG-RATE-LIMIT-001 high",
    ],
    [
      "the API docs open by default",
      /(SWAGGER_REQUIRE_AUTH: z[^,]*?\.prefault\()"true"/,
      '$1"false"',
      "AUTO-CFG-SWAGGER-001 high",
    ],
    [
      "settings that do not load",
      /\bbuildEnv\b/g,
      "gone",
      "AUTO-CFG-ENV-001 high",
    ],
  ])(
    "is a high finding for %s",
    (_label, from, to, finding) => {
      replace(from, to);
      expect(findings()).toEqual([finding]);
    },
    30_000,
  );
});
