import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * #586, ADR-0163. The policy lets a High finding be accepted for at most 90 days, and nothing
 * could tell the gate so. These run the two real scripts on an `npm` that prints a made-up
 * answer, as npm-audit-scan.test.ts does: a mistake here lets a real High through.
 */
const ROOT = path.resolve(__dirname, "../../..");
const CHECK = path.join(ROOT, "scripts/security/security-delta-check.mjs");
const GATE = path.join(ROOT, "scripts/security/evaluate-gate.mjs");
const LIST = path.join(ROOT, "docs/reference/security/accepted-findings.json");

const A = "GHSA-2222-2222-2222";
const B = "GHSA-3333-3333-3333";
const MAX_DAYS = 90;

/** The date that many days from today, in UTC. */
const day = (offset: number): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

const entry = (overrides: Record<string, unknown> = {}) => ({
  advisory: A,
  package: "left",
  severity: "high",
  justification: "No release has the fix yet.",
  compensatingControls: "The app never calls the function.",
  approvedBy: "repository owner",
  approvedAtUtc: day(-10),
  reviewAtUtc: day(20),
  expiresAtUtc: day(60),
  ...overrides,
});

/** An advisory as npm lists it under `via`, in the package that has the hole. */
const hole = (id: string, name: string, severity = "high") => ({
  source: 1,
  name,
  severity,
  url: `https://github.com/advisories/${id}`,
  range: "<2.0.0",
});
/** A string in `via` names another package of the answer. */
const vulnerable = (severity: string, ...via: unknown[]) => ({ severity, via });

type Finding = { id: string; status: string; exception?: unknown };
type Reason = { id: string; reason: string; advisories?: string[] };

/** Runs the delta check, then the gate on its report. `list` is the text of the file. */
const judge = (vulnerabilities: Record<string, unknown>, list?: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "accepted-findings-"));
  const at = (name: string) => path.join(dir, name);
  const readJson = (name: string) =>
    fs.existsSync(at(name))
      ? JSON.parse(fs.readFileSync(at(name), "utf-8"))
      : undefined;
  const node = (script: string, ...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      cwd: ROOT,
      encoding: "utf-8",
      env: { PATH: `${dir}:/usr/bin:/bin` },
    });

  try {
    fs.writeFileSync(
      at("answer"),
      JSON.stringify({
        auditReportVersion: 2,
        vulnerabilities,
        metadata: { vulnerabilities: {}, dependencies: { total: 9 } },
      }),
    );
    fs.writeFileSync(at("npm"), `#!/bin/sh\ncat "${at("answer")}"\nexit 1\n`, {
      mode: 0o755,
    });
    if (list !== undefined) fs.writeFileSync(at("list.json"), list);

    const check = node(
      CHECK,
      ...["--output", at("report.json"), "--audit-raw", at("raw.json")],
      ...["--accepted", at("list.json")],
    );
    const gate = node(
      GATE,
      ...["--input", at("report.json"), "--output", at("result.json")],
    );
    const result = readJson("result.json") as
      | { blockingFindings: Reason[]; backlogWarnings: Reason[] }
      | undefined;
    return {
      checked: check.status === 0,
      passed: check.status === 0 && gate.status === 0,
      said: check.stderr + gate.stderr,
      findings: readJson("report.json")?.findings as Finding[] | undefined,
      blocked: result?.blockingFindings,
      warnings: result?.backlogWarnings,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

// One run for all of them: each case is a package of its own, and the gate judges each alone.
describe("what the gate says of a High that is, or is not, accepted (#586)", () => {
  const ended = { approvedAtUtc: day(-60), expiresAtUtc: day(-1) };
  const vulnerabilities = {
    unlisted: vulnerable("high", hole(A, "unlisted")),
    listed: vulnerable("high", hole(A, "listed")),
    "new-advisory": vulnerable(
      "high",
      hole(A, "new-advisory"),
      hole(B, "new-advisory"),
    ),
    "lesser-advisory": vulnerable(
      "high",
      hole(A, "lesser-advisory"),
      hole(B, "lesser-advisory", "moderate"),
    ),
    "was-medium": vulnerable("high", hole(A, "was-medium")),

    // Vulnerable only through `listed`, two levels up, with a loop between them.
    middle: vulnerable("high", "listed", "top"),
    top: vulnerable("high", "middle"),
    "parent-with-its-own": vulnerable(
      "high",
      "listed",
      hole(B, "parent-with-its-own"),
    ),

    // Nothing says where the whole finding comes from.
    "via-unknown-package": vulnerable("high", "listed", "gone"),
    "via-no-url": vulnerable("high", "listed", {
      ...hole(B, "via-no-url"),
      url: undefined,
    }),
    "via-unknown-severity": vulnerable(
      "high",
      "listed",
      hole(B, "via-unknown-severity", "severe"),
    ),
    "via-lesser-only": vulnerable(
      "high",
      hole(A, "via-lesser-only", "moderate"),
    ),
    "via-nothing": vulnerable("high"),

    critical: vulnerable("critical", hole(A, "critical", "critical")),

    ended: vulnerable("high", hole(A, "ended")),
    "ends-today": vulnerable("high", hole(A, "ends-today")),
    "90-days": vulnerable("high", hole(A, "90-days")),
    "91-days": vulnerable("high", hole(A, "91-days")),
    "approved-ahead": vulnerable("high", hole(A, "approved-ahead")),
    "one-of-two-ended": vulnerable(
      "high",
      hole(A, "one-of-two-ended"),
      hole(B, "one-of-two-ended"),
    ),
    "medium-ended": vulnerable("moderate", hole(A, "medium-ended", "moderate")),
  };
  const entries = [
    ...["listed", "new-advisory", "lesser-advisory", "via-lesser-only"].map(
      (name) => entry({ package: name }),
    ),
    // The advisory of `unlisted` is accepted in other packages, and not in that one.
    entry({ package: "was-medium", severity: "medium" }),
    entry({ package: "critical", severity: "critical" }),
    entry({ package: "ended", ...ended }),
    // An entry ends as its last date begins, in UTC.
    entry({ package: "ends-today", ...ended, expiresAtUtc: day(0) }),
    // Both end within 90 days from now.
    entry({
      package: "90-days",
      approvedAtUtc: day(-50),
      expiresAtUtc: day(MAX_DAYS - 50),
    }),
    entry({
      package: "91-days",
      approvedAtUtc: day(-50),
      expiresAtUtc: day(MAX_DAYS - 50 + 1),
    }),
    entry({
      package: "approved-ahead",
      approvedAtUtc: day(20),
      expiresAtUtc: day(MAX_DAYS + 10),
    }),
    entry({ package: "one-of-two-ended" }),
    entry({ package: "one-of-two-ended", advisory: B, ...ended }),
    entry({ package: "medium-ended", severity: "medium", ...ended }),
  ];

  let verdict: ReturnType<typeof judge>;
  beforeAll(() => {
    verdict = judge(vulnerabilities, JSON.stringify(entries));
  }, 30_000);

  const reasonFor = (name: string) =>
    verdict.blocked?.find(({ id }) => id === `AUTO-NPM-${name}`);

  it("judges every package, and passes none that it does not name", () => {
    expect(verdict.checked).toBe(true);
    expect(
      verdict.findings
        ?.map(({ id }) => id)
        .filter((id) => id.startsWith("AUTO-NPM-")),
    ).toEqual(Object.keys(vulnerabilities).map((name) => `AUTO-NPM-${name}`));

    const blocked = verdict.blocked?.map(({ id }) =>
      id.replace("AUTO-NPM-", ""),
    );
    expect(
      Object.keys(vulnerabilities).filter((name) => !blocked?.includes(name)),
    ).toEqual([
      "listed",
      "lesser-advisory",
      "middle",
      "top",
      "90-days",
      "medium-ended",
    ]);
  });

  it("puts the entry beside the finding it accepts", () => {
    expect(
      verdict.findings?.find(({ id }) => id === "AUTO-NPM-top"),
    ).toMatchObject({
      status: "accepted",
      exception: [entry({ package: "listed" })],
      advisories: [{ id: A, package: "listed", severity: "high" }],
    });
  });

  it.each([
    ["unlisted", [`${A}:high`]],
    ["new-advisory", [`${A}:high`, `${B}:high`]],
    ["was-medium", [`${A}:high`]],
    ["parent-with-its-own", [`${A}:high`, `${B}:high`]],
    ["via-unknown-package", [`${A}:high`, "unnamed:unknown"]],
    ["via-no-url", [`${A}:high`, "unnamed:high"]],
    ["via-unknown-severity", [`${A}:high`, `${B}:severe`]],
    ["via-lesser-only", [`${A}:medium`]],
    ["via-nothing", []],
  ])("leaves %s open, and names its advisories", (name, advisories) => {
    expect(reasonFor(name)).toMatchObject({
      status: "open",
      reason: "unresolved high/critical finding",
      advisories,
    });
    expect(verdict.said).toContain(`BLOCK: AUTO-NPM-${name} `);
  });

  it.each([
    ["critical", "severity critical not allowed for accepted risk"],
    ["ended", `${A}: exception is expired`],
    ["ends-today", `${A}: exception is expired`],
    ["91-days", `${A}: exception expiry exceeds max 90 days`],
    ["approved-ahead", `${A}: exception expiry exceeds max 90 days`],
    ["one-of-two-ended", `${B}: exception is expired`],
  ])("refuses the acceptance of %s", (name, reason) => {
    expect(reasonFor(name)).toMatchObject({
      status: "accepted",
      reason: `accepted risk invalid: ${reason}`,
    });
  });

  it("warns of a Medium whose acceptance has ended", () => {
    const reason = `accepted risk invalid: ${A}: exception is expired`;
    expect(verdict.warnings).toEqual([
      { id: "AUTO-NPM-medium-ended", severity: "medium", reason },
    ]);
    expect(verdict.said).toContain(`reason=${reason}`);
  });
});

describe("the security gate and the list of accepted findings (#586)", () => {
  const high = { left: vulnerable("high", hole(A, "left")) };

  it("passes when every High is accepted", () => {
    expect(judge(high, JSON.stringify([entry()])).passed).toBe(true);
  }, 30_000);

  it("blocks a High when there is no list", () => {
    const { checked, passed } = judge(high);
    expect({ checked, passed }).toEqual({ checked: true, passed: false });
  }, 30_000);

  it.each([
    ["is not JSON", "["],
    [
      "has an entry with no end date",
      JSON.stringify([entry({ expiresAtUtc: undefined })]),
    ],
  ])(
    "stops, and leaves no report, when the list %s",
    (_, list) => {
      const { checked, passed, said, findings } = judge({}, list);

      expect({ checked, passed }).toEqual({ checked: false, passed: false });
      expect(said).toContain("The list of accepted findings cannot be used");
      expect(findings).toBeUndefined();
    },
    30_000,
  );
});

describe("reading the list of accepted findings", () => {
  const REQUIRED = [
    "advisory",
    "package",
    "severity",
    "justification",
    "compensatingControls",
    "approvedBy",
    "approvedAtUtc",
    "reviewAtUtc",
    "expiresAtUtc",
  ];
  const read = (lists: unknown[]): string[] => {
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { readAcceptedFindings } = await import("./scripts/security/accepted-findings.mjs");
         const said = JSON.parse(process.argv[1]).map((list) => {
           try { readAcceptedFindings(JSON.stringify(list)); return "read"; }
           catch (error) { return error.message; }
         });
         process.stdout.write(JSON.stringify(said));`,
        JSON.stringify(lists),
      ],
      { cwd: ROOT, encoding: "utf-8" },
    );
    expect(result.stderr).toBe("");
    return JSON.parse(result.stdout) as string[];
  };

  it("names the entry and the field that is missing or blank", () => {
    const missing = read(
      REQUIRED.map((field) => [entry({ [field]: undefined })]),
    );
    const blank = read(
      REQUIRED.map((field) => [entry(), entry({ [field]: " " })]),
    );

    REQUIRED.forEach((field, i) => {
      expect(missing[i]).toContain(`entry 1 has no \`${field}\``);
      expect(blank[i]).toContain(`entry 2 has no \`${field}\``);
    });
  });

  it.each([
    ["is no advisory", "`advisory`", [entry({ advisory: "left" })]],
    // A rule of our own is fixed, never accepted.
    [
      "is a rule of ours",
      "`advisory`",
      [entry({ advisory: "AUTO-CFG-TLS-001" })],
    ],
    ["has npm's word", "`severity`", [entry({ severity: "moderate" })]],
    [
      "has no such day",
      "`expiresAtUtc`",
      [entry({ expiresAtUtc: "2027-02-30" })],
    ],
    ["has no date", "`expiresAtUtc`", [entry({ expiresAtUtc: "never" })]],
    [
      "has a date in words",
      "`approvedAtUtc`",
      [entry({ approvedAtUtc: "2 January 2027" })],
    ],
    ["is there twice", "twice", [entry(), entry({ expiresAtUtc: day(80) })]],
    ["is nothing", "entry 1", [null]],
    ["is not in a list", "no list", { accepted: [entry()] }],
  ])("refuses an entry that %s", (_, reason, list) => {
    expect(read([list])[0]).toContain(reason);
  });

  it("takes an empty list, and one advisory in two packages", () => {
    expect(read([[], [entry(), entry({ package: "right" })]])).toEqual([
      "read",
      "read",
    ]);
  });

  // Not whether an entry has ended: that would fail by itself on the day.
  it("takes the committed one, and no entry in it is for over 90 days", () => {
    const committed = JSON.parse(fs.readFileSync(LIST, "utf-8")) as {
      approvedAtUtc: string;
      expiresAtUtc: string;
    }[];

    expect(read([committed])).toEqual(["read"]);
    const tooLong = committed.filter(
      ({ approvedAtUtc, expiresAtUtc }) =>
        Date.parse(expiresAtUtc) - Date.parse(approvedAtUtc) >
        MAX_DAYS * 24 * 60 * 60 * 1000,
    );
    expect(tooLong).toEqual([]);
  });
});
