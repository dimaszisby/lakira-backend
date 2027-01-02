import fs from "node:fs";
import path from "node:path";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import {
  isPrivateFinding,
  masterControls,
  newestCompletedRun,
  revealingColumns,
  tableHeader,
  tableRows,
} from "../../../scripts/security/audit-records.js";

const ROOT = process.cwd();
const AUDIT_ROOT = path.join(ROOT, "docs/internal/audits/security");
const TEMPLATE_ROOT = path.join(
  ROOT,
  "docs/reference/security/audit-run-template",
);
const TMP_ROOT = path.join(ROOT, "tmp/security/framework-tests");
const INIT_SCRIPT = path.join(ROOT, "scripts/security/init-audit-doc-kit.mjs");
const GATE_SCRIPT = path.join(ROOT, "scripts/security/evaluate-gate.mjs");
const GATE_POLICY = path.join(
  ROOT,
  "docs/reference/security/ci-gate-policy.json",
);

const SAMPLE_AUDIT_DATE = "2099-12-31";
const SAMPLE_AUDIT_DIR = path.join(AUDIT_ROOT, `audit-${SAMPLE_AUDIT_DATE}`);

// `scripts/bootstrap-fork.sh` removes `docs/internal/` on fork, taking the dated
// audit runs with it. The framework — template, gate policy, init script — ships and
// must still be validated; the assertions about *this project's* audit history cannot
// be. Guarding here keeps a fresh fork green instead of red on first `npm test`.
const AUDIT_RUNS = fs.existsSync(AUDIT_ROOT)
  ? fs
      .readdirSync(AUDIT_ROOT)
      .filter((entry) => /^audit-\d{4}-\d{2}-\d{2}$/.test(entry))
  : [];
const HAS_AUDIT_HISTORY =
  AUDIT_RUNS.length > 0 && fs.existsSync(path.join(AUDIT_ROOT, "index.md"));
const itWithAuditHistory = HAS_AUDIT_HISTORY ? it : it.skip;

const MASTER_CHECKLIST = path.join(
  ROOT,
  "docs/reference/security/security-audit-master-checklist.md",
);
const CONTROL_CATALOG = path.join(
  ROOT,
  "docs/reference/security/control-catalog-asvs-ssdf.md",
);

/** The newest run the index calls completed: the one whose records are checked. */
const CURRENT_RUN = HAS_AUDIT_HISTORY
  ? newestCompletedRun(
      fs.readFileSync(path.join(AUDIT_ROOT, "index.md"), "utf8"),
    )
  : undefined;
const currentAuditDir = (): string => path.join(ROOT, CURRENT_RUN!.folder);
// A fork's first run is in the index before it is completed.
const itWithCompletedRun = CURRENT_RUN ? it : it.skip;

const REQUIRED_AUDIT_FILES = [
  "README.md",
  "audit-plan.md",
  "audit-checklist.md",
  "threat-model.md",
  "control-matrix.md",
  "findings-log.md",
  "remediation-plan.md",
  "decisions.md",
  "incidents.md",
  "metrics-tracker.md",
  "portfolio-summary.md",
];

const FINDINGS_REQUIRED_COLUMNS = [
  "finding_id",
  "title",
  "domain",
  "severity",
  "cvss",
  "likelihood",
  "impact",
  "business_risk",
  "owasp_asvs_ref",
  "owasp_top10_ref",
  "nist_ssdf_ref",
  "cwe_ref",
  "affected_assets",
  "entry_points",
  "evidence_refs",
  "repro_steps",
  "status",
  "owner",
  "sla_due_date",
  "target_fix_version",
  "verified_date",
  "notes",
];

const THREAT_REQUIRED_COLUMNS = [
  "threat_id",
  "stride_category",
  "asset",
  "actor",
  "entry_point",
  "trust_boundary",
  "preconditions",
  "attack_path",
  "impact",
  "existing_controls",
  "proposed_controls",
  "risk_rating",
];

const CONTROL_REQUIRED_COLUMNS = [
  "control_id",
  "control_objective",
  "framework_mapping",
  "implementation_status",
  "verification_method",
  "evidence_refs",
  "gap_level",
  "remediation_link",
];

const runNodeScript = (
  scriptPath: string,
  args: string[],
): SpawnSyncReturns<string> =>
  spawnSync("node", [scriptPath, ...args], {
    cwd: ROOT,
    encoding: "utf8",
  });

const assertExitCode = (
  result: SpawnSyncReturns<string>,
  expected: number,
): void => {
  if (result.status !== expected) {
    throw new Error(
      `Expected exit code ${expected}, got ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
};

const stripMarkdownCode = (value: string): string =>
  value.replaceAll("`", "").trim();

const expectColumnsPresent = (
  markdownPath: string,
  requiredColumns: string[],
): void => {
  const content = fs.readFileSync(markdownPath, "utf8");
  const headerColumns = tableHeader(content);
  expect(headerColumns).toEqual(expect.arrayContaining(requiredColumns));
};

const writeJson = (filePath: string, payload: unknown): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
};

const buildDeltaReport = (findings: unknown[]) => ({
  schemaVersion: "1.0.0",
  generatedAtUtc: "2026-02-18T00:00:00.000Z",
  findings,
});

beforeAll(() => {
  fs.rmSync(SAMPLE_AUDIT_DIR, { recursive: true, force: true });
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  fs.mkdirSync(TMP_ROOT, { recursive: true });
});

afterAll(() => {
  fs.rmSync(SAMPLE_AUDIT_DIR, { recursive: true, force: true });
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

describe("security framework validation suite", () => {
  it("template completeness: init script creates every required audit artifact", () => {
    const initResult = runNodeScript(INIT_SCRIPT, [
      "--date",
      SAMPLE_AUDIT_DATE,
      "--force",
    ]);
    assertExitCode(initResult, 0);

    for (const fileName of REQUIRED_AUDIT_FILES) {
      const artifactPath = path.join(SAMPLE_AUDIT_DIR, fileName);
      expect(fs.existsSync(artifactPath)).toBe(true);
    }
  });

  it("template completeness: a new run lists every control of the master checklist", () => {
    const initResult = runNodeScript(INIT_SCRIPT, [
      "--date",
      SAMPLE_AUDIT_DATE,
      "--force",
    ]);
    assertExitCode(initResult, 0);

    const controls = masterControls(fs.readFileSync(MASTER_CHECKLIST, "utf8"));
    const ids = controls.map((control) => control.id);
    expect(ids.length).toBeGreaterThan(0);

    const idsIn = (file: string, column: string) =>
      tableRows(fs.readFileSync(path.join(SAMPLE_AUDIT_DIR, file), "utf8")).map(
        (row) => stripMarkdownCode(row[column]),
      );
    expect(idsIn("audit-checklist.md", "Control ID")).toEqual(ids);
    expect(idsIn("control-matrix.md", "control_id")).toEqual(ids);

    const [first] = tableRows(
      fs.readFileSync(path.join(SAMPLE_AUDIT_DIR, "control-matrix.md"), "utf8"),
    );
    expect(first.framework_mapping).toBe(controls[0].mapping);
    expect(
      fs.readFileSync(
        path.join(SAMPLE_AUDIT_DIR, "audit-checklist.md"),
        "utf8",
      ),
    ).toContain(`- Controls: ${ids.length}`);
  });

  it("control mapping: the catalog and the master checklist agree", () => {
    const controls = masterControls(fs.readFileSync(MASTER_CHECKLIST, "utf8"));
    const ids = controls.map((control) => control.id);
    expect(new Set(ids).size).toBe(ids.length);

    const catalog = tableRows(fs.readFileSync(CONTROL_CATALOG, "utf8"));
    expect(catalog.map((row) => row["Control ID"])).toEqual(ids);

    // The catalog spells a Top 10 entry out (`A07 Identification and …`).
    const codes = (value: string) =>
      value.split(",").map((entry) => entry.trim().split(" ")[0]);
    const mismatched = controls
      .filter((control, i) => {
        const row = catalog[i];
        return (
          `${codes(row["OWASP ASVS (L2)"])}` !== `${codes(control.asvs)}` ||
          `${codes(row["OWASP Top 10 (2021)"])}` !==
            `${codes(control.top10)}` ||
          `${codes(row["NIST SSDF (SP 800-218)"])}` !== `${codes(control.ssdf)}`
        );
      })
      .map((control) => control.id);
    expect(mismatched).toEqual([]);
  });

  it("control mapping: every control has a method, evidence, a severity and a mapping", () => {
    const rows = tableRows(fs.readFileSync(MASTER_CHECKLIST, "utf8"));
    const incomplete = rows
      .filter((row) => Object.values(row).some((cell) => cell === ""))
      .map((row) => row["Control ID"]);
    expect(incomplete).toEqual([]);
  });

  it("test steps: name controls and tests that exist", () => {
    const steps = fs.readFileSync(
      path.join(ROOT, "docs/how-to/security/test-the-security-controls.md"),
      "utf8",
    );
    const ids = masterControls(fs.readFileSync(MASTER_CHECKLIST, "utf8")).map(
      ({ id }) => id,
    );
    const named = [...steps.matchAll(/\bLC-[A-Z]+-\d+\b/g)].map(([id]) => id);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((id) => !ids.includes(id))).toEqual([]);

    // | What must hold | `file.test.ts` | the test's name |
    const tests = [
      ...steps.matchAll(/^\|[^|]+\| `([\w-]+\.test\.ts)`\s*\|([^|]+)\|$/gm),
    ].map(([, file, name]) => ({ file, name: name.trim() }));
    expect(tests.length).toBeGreaterThan(0);
    const missing = tests.filter(
      ({ file, name }) =>
        !fs
          .readFileSync(
            path.join(ROOT, "__tests__/integration/api", file),
            "utf8",
          )
          .includes(`"${name}"`),
    );
    expect(missing).toEqual([]);
  });

  it("current run: the newest completed one, whatever comes after it", () => {
    const index = (rows: string[]) =>
      [
        "| Audit Date | Folder | Type | Status | Highlights |",
        "| --- | --- | --- | --- | --- |",
        ...rows,
      ].join("\n");
    const row = (date: string, status: string) =>
      `| ${date} | \`docs/internal/audits/security/audit-${date}\` | Full | ${status} | x |`;

    expect(
      newestCompletedRun(
        index([
          row("2030-01-01", "Completed (historical)"),
          row("2030-04-01", "Completed"),
          row("2030-07-01", "Not carried out, replaced by 2030-09-01"),
          row("2030-10-01", "In progress"),
        ]),
      ),
    ).toEqual({
      date: "2030-04-01",
      folder: "docs/internal/audits/security/audit-2030-04-01",
    });
    expect(
      newestCompletedRun(index([row("2030-10-01", "Planned (not completed)")])),
    ).toBeUndefined();
  });

  it("private findings: the public row shows an id, a severity, a status and the advisory", () => {
    const row = {
      finding_id: "SEC-20300401-001",
      title: "private",
      domain: "private",
      severity: "Medium",
      evidence_refs: "`private: GHSA-ab12-cd34-ef56`",
      repro_steps: "private",
      status: "Open",
    };
    expect(isPrivateFinding(row)).toBe(true);
    expect(revealingColumns(row)).toEqual([]);

    expect(
      revealingColumns({
        ...row,
        domain: "Authentication",
        repro_steps: "",
        evidence_refs: "private: GHSA-ab12-cd34-ef56, src/app.ts:12",
      }),
    ).toEqual(["domain", "evidence_refs", "repro_steps"]);

    // Any other finding is written in full.
    const open = { ...row, domain: "CI/CD", evidence_refs: "`ci.yml:4`" };
    expect(isPrivateFinding(open)).toBe(false);
    expect(revealingColumns(open)).toEqual([]);
  });

  it("schema conformance: shipped templates include required sections and columns", () => {
    const templateFiles = [
      "run-README.md",
      "audit-plan.md",
      "audit-checklist.md",
      "threat-model.md",
      "control-matrix.md",
      "findings-log.md",
      "remediation-plan.md",
      "decisions.md",
      "incidents.md",
      "metrics-tracker.md",
      "portfolio-summary.md",
    ];

    for (const templateName of templateFiles) {
      const templatePath = path.join(TEMPLATE_ROOT, templateName);
      expect(fs.existsSync(templatePath)).toBe(true);
      const content = fs.readFileSync(templatePath, "utf8");
      expect(content).toContain("## Definition of Done");
    }

    expectColumnsPresent(
      path.join(TEMPLATE_ROOT, "findings-log.md"),
      FINDINGS_REQUIRED_COLUMNS,
    );
    expectColumnsPresent(
      path.join(TEMPLATE_ROOT, "threat-model.md"),
      THREAT_REQUIRED_COLUMNS,
    );
    expectColumnsPresent(
      path.join(TEMPLATE_ROOT, "control-matrix.md"),
      CONTROL_REQUIRED_COLUMNS,
    );
  });

  itWithCompletedRun(
    "schema conformance: the current audit run matches the template columns",
    () => {
      const auditDir = currentAuditDir();
      expectColumnsPresent(
        path.join(auditDir, "findings-log.md"),
        FINDINGS_REQUIRED_COLUMNS,
      );
      expectColumnsPresent(
        path.join(auditDir, "threat-model.md"),
        THREAT_REQUIRED_COLUMNS,
      );
      expectColumnsPresent(
        path.join(auditDir, "control-matrix.md"),
        CONTROL_REQUIRED_COLUMNS,
      );
    },
  );

  itWithCompletedRun(
    "completeness: every control of the current run has a status and evidence",
    () => {
      const auditDir = currentAuditDir();
      const checklist = fs.readFileSync(
        path.join(auditDir, "audit-checklist.md"),
        "utf8",
      );
      const rows = tableRows(checklist);
      expect(rows.length).toBeGreaterThan(0);
      const unfinished = rows
        .filter(
          (row) =>
            ["", "[ ]"].includes(row.Status) || row["Evidence Ref"] === "",
        )
        .map((row) => row["Control ID"]);
      expect(unfinished).toEqual([]);

      // The start script writes how many controls there were, so a row that was
      // deleted is missed. Runs from before it have no such line.
      const listed = /^- Controls: (\d+)$/m.exec(checklist)?.[1];
      if (listed) expect(rows).toHaveLength(Number(listed));

      const matrix = tableRows(
        fs.readFileSync(path.join(auditDir, "control-matrix.md"), "utf8"),
      );
      expect(
        matrix
          .filter(
            (row) =>
              row.evidence_refs === "" || /\//.test(row.implementation_status),
          )
          .map((row) => row.control_id),
      ).toEqual([]);
      const unexplained = matrix
        .filter(
          (row) =>
            /^(partial|missing)/i.test(row.implementation_status) &&
            !row.remediation_link.includes("SEC-"),
        )
        .map((row) => row.control_id);
      expect(unexplained).toEqual([]);
    },
  );

  itWithCompletedRun(
    "traceability: each finding maps to controls and includes evidence references",
    () => {
      const auditDir = currentAuditDir();
      const findingsRows = tableRows(
        fs.readFileSync(path.join(auditDir, "findings-log.md"), "utf8"),
      );
      const controlRows = tableRows(
        fs.readFileSync(path.join(auditDir, "control-matrix.md"), "utf8"),
      );

      const linkedFindingIds = new Set<string>();
      for (const row of controlRows) {
        const links = (row.remediation_link ?? "")
          .split(",")
          .map((item) => stripMarkdownCode(item))
          .filter((item) => item.startsWith("SEC-"));
        for (const link of links) linkedFindingIds.add(link);
      }

      const findingRows = findingsRows.filter((row) =>
        (row.finding_id ?? "").startsWith("SEC-"),
      );
      expect(findingRows.length).toBeGreaterThan(0);

      for (const row of findingRows) {
        const findingId = stripMarkdownCode(row.finding_id ?? "");
        const evidenceRefs = stripMarkdownCode(row.evidence_refs ?? "");

        expect(evidenceRefs).not.toBe("");
        expect(evidenceRefs.toLowerCase()).not.toBe("n/a");
        // A link would name the control, and so where the hole is.
        expect({
          findingId,
          linked: linkedFindingIds.has(findingId),
        }).toEqual({ findingId, linked: !isPrivateFinding(row) });
        expect({ findingId, reveals: revealingColumns(row) }).toEqual({
          findingId,
          reveals: [],
        });
      }
    },
  );

  itWithAuditHistory(
    "recurrence continuity: audit index links valid run folders in chronological order",
    () => {
      const indexRows = tableRows(
        fs.readFileSync(path.join(AUDIT_ROOT, "index.md"), "utf8"),
      );
      expect(indexRows.length).toBeGreaterThanOrEqual(1);

      let previousDate = "";
      for (const row of indexRows) {
        const auditDate = stripMarkdownCode(row["Audit Date"] ?? "");
        const folderPath = stripMarkdownCode(row.Folder ?? "");
        const fullFolderPath = path.join(ROOT, folderPath);
        const folderName = path.basename(folderPath);
        const hasReadme = fs.existsSync(path.join(fullFolderPath, "README.md"));
        const hasLegacyCoreArtifact = fs.existsSync(
          path.join(fullFolderPath, "threat-model.md"),
        );

        expect(folderName).toBe(`audit-${auditDate}`);
        expect(fs.existsSync(fullFolderPath)).toBe(true);
        expect(hasReadme || hasLegacyCoreArtifact).toBe(true);
        if (previousDate) {
          expect(auditDate >= previousDate).toBe(true);
        }
        previousDate = auditDate;
      }
    },
  );

  itWithCompletedRun(
    "portfolio sanitization: summary excludes sensitive details while preserving mitigation narrative",
    () => {
      const portfolioPath = path.join(
        currentAuditDir(),
        "portfolio-summary.md",
      );
      const content = fs.readFileSync(portfolioPath, "utf8");

      const forbiddenPatterns = [
        /JWT_SECRET/i,
        /DB_PASSWORD/i,
        /DATABASE_URL/i,
        /PRIVATE KEY/i,
        /tmp\/security/i,
        /src\//i,
        /\/api\/v1\//i,
        /127\.0\.0\.1/i,
        /postgres:\/\//i,
      ];

      for (const pattern of forbiddenPatterns) {
        expect(pattern.test(content)).toBe(false);
      }

      expect(content).toContain("## Findings Overview");
      expect(content).toContain("## Remediation Posture");
    },
  );

  it("gate policy: open critical finding fails", () => {
    const inputPath = path.join(TMP_ROOT, "critical-open-input.json");
    const outputPath = path.join(TMP_ROOT, "critical-open-output.json");
    writeJson(
      inputPath,
      buildDeltaReport([
        {
          id: "SIM-CRIT-001",
          severity: "critical",
          status: "open",
          targetFixVersion: "next-patch",
          slaDueDate: "2026-02-19T00:00:00.000Z",
        },
      ]),
    );

    const result = runNodeScript(GATE_SCRIPT, [
      "--input",
      inputPath,
      "--policy",
      GATE_POLICY,
      "--output",
      outputPath,
    ]);
    assertExitCode(result, 1);

    const gateResult = JSON.parse(fs.readFileSync(outputPath, "utf8")) as {
      passed: boolean;
      totals: { blocking: number };
    };
    expect(gateResult.passed).toBe(false);
    expect(gateResult.totals.blocking).toBe(1);
  });

  it("gate policy: accepted high with valid exception passes", () => {
    const inputPath = path.join(TMP_ROOT, "high-accepted-input.json");
    const outputPath = path.join(TMP_ROOT, "high-accepted-output.json");
    const futureDate = new Date();
    futureDate.setUTCDate(futureDate.getUTCDate() + 14);

    writeJson(
      inputPath,
      buildDeltaReport([
        {
          id: "SIM-HIGH-001",
          severity: "high",
          status: "accepted",
          exception: {
            approvedAtUtc: new Date().toISOString(),
            expiresAtUtc: futureDate.toISOString(),
          },
          targetFixVersion: "next-patch",
          slaDueDate: "2026-02-25T00:00:00.000Z",
        },
      ]),
    );

    const result = runNodeScript(GATE_SCRIPT, [
      "--input",
      inputPath,
      "--policy",
      GATE_POLICY,
      "--output",
      outputPath,
    ]);
    assertExitCode(result, 0);

    const gateResult = JSON.parse(fs.readFileSync(outputPath, "utf8")) as {
      passed: boolean;
      totals: { blocking: number };
    };
    expect(gateResult.passed).toBe(true);
    expect(gateResult.totals.blocking).toBe(0);
  });

  it("gate policy: open medium remains non-blocking and logs backlog warning when tracking fields are missing", () => {
    const inputPath = path.join(TMP_ROOT, "medium-open-input.json");
    const outputPath = path.join(TMP_ROOT, "medium-open-output.json");
    writeJson(
      inputPath,
      buildDeltaReport([
        {
          id: "SIM-MED-001",
          severity: "medium",
          status: "open",
        },
      ]),
    );

    const result = runNodeScript(GATE_SCRIPT, [
      "--input",
      inputPath,
      "--policy",
      GATE_POLICY,
      "--output",
      outputPath,
    ]);
    assertExitCode(result, 0);

    const gateResult = JSON.parse(fs.readFileSync(outputPath, "utf8")) as {
      passed: boolean;
      totals: { blocking: number; backlogWarnings: number };
    };
    expect(gateResult.passed).toBe(true);
    expect(gateResult.totals.blocking).toBe(0);
    expect(gateResult.totals.backlogWarnings).toBe(1);
  });

  // #506: whatever the gate cannot judge fails it.
  const runGate = (name: string, report: unknown, policy?: unknown) => {
    const inputPath = path.join(TMP_ROOT, `${name}-input.json`);
    const outputPath = path.join(TMP_ROOT, `${name}-output.json`);
    const policyPath = policy
      ? path.join(TMP_ROOT, `${name}-policy.json`)
      : GATE_POLICY;
    writeJson(inputPath, report);
    if (policy) writeJson(policyPath, policy);
    // A result an earlier run left.
    writeJson(outputPath, { passed: true });

    const result = runNodeScript(GATE_SCRIPT, [
      "--input",
      inputPath,
      "--policy",
      policyPath,
      "--output",
      outputPath,
    ]);
    const gateResult = fs.existsSync(outputPath)
      ? (JSON.parse(fs.readFileSync(outputPath, "utf8")) as {
          passed: boolean;
          blockingFindings: { id: string; reason: string }[];
        })
      : undefined;
    return { result, gateResult };
  };
  const highFinding = (overrides: Record<string, unknown>) => ({
    id: "SIM-HIGH-002",
    severity: "high",
    status: "open",
    ...overrides,
  });

  it("gate policy: a report with no list of findings fails, and leaves no earlier result", () => {
    for (const report of [{}, { findings: {} }]) {
      const { result, gateResult } = runGate("no-findings-list", report);
      assertExitCode(result, 1);
      expect(result.stderr).toContain("the report has no list `findings`");
      expect(gateResult).toBeUndefined();
    }
  });

  it("gate policy: a status the policy does not know counts as open", () => {
    const statuses = ["fixed", "in progress", "in_progress", "open", undefined];
    const { result, gateResult } = runGate(
      "unknown-status",
      buildDeltaReport(
        statuses.map((status, i) => highFinding({ id: `S-${i}`, status })),
      ),
    );
    assertExitCode(result, 1);
    expect(gateResult?.passed).toBe(false);
    expect(gateResult?.blockingFindings.map(({ id }) => id)).toEqual([
      "S-0",
      "S-1",
      "S-2",
      "S-3",
      "S-4",
    ]);
    expect(gateResult?.blockingFindings[0].reason).toContain(
      "status the policy does not know",
    );
  });

  it("gate policy: a resolved high passes", () => {
    const { result, gateResult } = runGate(
      "resolved-high",
      buildDeltaReport([
        highFinding({ status: "verified" }),
        highFinding({ status: "Closed" }),
      ]),
    );
    assertExitCode(result, 0);
    expect(gateResult?.passed).toBe(true);
  });

  it("gate policy: a severity the policy does not know blocks", () => {
    const { result, gateResult } = runGate(
      "unknown-severity",
      buildDeltaReport([
        highFinding({ id: "V-0", severity: "severe" }),
        highFinding({ id: "V-1", severity: undefined }),
        highFinding({ id: "V-2", severity: "info" }),
      ]),
    );
    assertExitCode(result, 1);
    expect(gateResult?.blockingFindings.map(({ id }) => id)).toEqual([
      "V-0",
      "V-1",
    ]);
  });

  it("gate policy: a policy without one of its lists fails", () => {
    const policy = JSON.parse(fs.readFileSync(GATE_POLICY, "utf8")) as Record<
      string,
      unknown
    >;
    for (const list of ["failOnSeverities", "severityOrder"]) {
      const { result } = runGate("short-policy", buildDeltaReport([]), {
        ...policy,
        [list]: [],
      });
      assertExitCode(result, 1);
      expect(result.stderr).toContain(`the policy has no list \`${list}\``);
    }
  });
});
