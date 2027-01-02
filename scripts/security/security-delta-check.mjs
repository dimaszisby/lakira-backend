#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import {
  acceptanceOf,
  advisoriesBehind,
  normalizeSeverity,
  readAcceptedFindings,
} from "./accepted-findings.mjs";
import { evaluateCorsMethodsRule } from "./cors-methods-rule.mjs";
import { readEnvDefaults } from "./env-defaults-rule.mjs";
import { scanWithRetries } from "./npm-audit-scan.mjs";

const ROOT = process.cwd();
// Where the CORS options are set (ADR-0061); rule CFG-CORS-001 reads the methods list here.
const PIPELINE_PATH = "src/shared/middleware/http-pipeline.ts";
const DEFAULT_OUTPUT = path.join(
  ROOT,
  "tmp/security/security-delta-report.json",
);
const DEFAULT_AUDIT_RAW = path.join(
  ROOT,
  "tmp/security/npm-audit-production.json",
);

const DEFAULT_ACCEPTED = path.join(
  ROOT,
  "docs/reference/security/accepted-findings.json",
);

// evaluate-gate.mjs writes it beside the report.
const GATE_RESULT = "security-gate-result.json";

const AUDIT_ARGS = ["audit", "--production", "--json"];
const AUDIT_TIMEOUT_MS = 60_000;
const AUDIT_RETRY_WAIT_MS = 2_000;

const parseArgs = () => {
  const args = process.argv.slice(2);
  const out = {
    output: DEFAULT_OUTPUT,
    auditRaw: DEFAULT_AUDIT_RAW,
    accepted: DEFAULT_ACCEPTED,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--output") {
      out.output = path.resolve(ROOT, args[i + 1]);
      i += 1;
    } else if (arg === "--audit-raw") {
      out.auditRaw = path.resolve(ROOT, args[i + 1]);
      i += 1;
    } else if (arg === "--accepted") {
      out.accepted = path.resolve(ROOT, args[i + 1]);
      i += 1;
    }
  }

  return out;
};

// No file accepts nothing.
const readAcceptedList = async (acceptedPath) => {
  let text;
  try {
    text = await fs.readFile(acceptedPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return readAcceptedFindings(text);
};

const addDays = (date, days) => {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
};

const addHours = (date, hours) => {
  const d = new Date(date);
  d.setUTCHours(d.getUTCHours() + hours);
  return d.toISOString();
};

const computeSlaDue = (severity, baseDate) => {
  switch (severity) {
    case "critical":
      return addHours(baseDate, 24);
    case "high":
      return addDays(baseDate, 7);
    case "medium":
      return addDays(baseDate, 30);
    default:
      return addDays(baseDate, 90);
  }
};

const parseJsonSafely = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const runNpmAudit = async (auditRawPath, nowIso, accepted) => {
  let result;
  const { answer, failure } = await scanWithRetries({
    ask: () => {
      // Offline, npm skips the request and prints a clean answer, so the setting is
      // turned off whatever the environment or an .npmrc says.
      result = spawnSync("npm", [...AUDIT_ARGS, "--offline=false"], {
        cwd: ROOT,
        encoding: "utf8",
        shell: false,
        maxBuffer: 1024 * 1024 * 16,
        timeout: AUDIT_TIMEOUT_MS,
      });
      // npm is missing, or did not finish in time.
      if (result.error) return { error: { summary: result.error.message } };
      return (
        parseJsonSafely((result.stdout || "").trim()) ??
        parseJsonSafely((result.stderr || "").trim())
      );
    },
    wait: () => sleep(AUDIT_RETRY_WAIT_MS),
  });

  await fs.mkdir(path.dirname(auditRawPath), { recursive: true });
  await fs.writeFile(auditRawPath, JSON.stringify(answer, null, 2), "utf8");

  if (failure !== null) {
    throw new Error(
      `The dependency scan did not run, so nothing is known about the packages: ${failure}. If npm's registry was down, run this again once it answers.`,
    );
  }

  const findings = [];

  for (const [pkg, vuln] of Object.entries(answer.vulnerabilities)) {
    const severity = normalizeSeverity(vuln?.severity);
    const cveOrGhsa = Array.isArray(vuln?.via)
      ? vuln.via
          .filter((v) => typeof v === "object" && v !== null)
          .map((v) => {
            if (Array.isArray(v.cwe) && v.cwe.length > 0)
              return v.cwe.join(", ");
            return v.url || v.source || v.name;
          })
          .filter(Boolean)
          .join(", ")
      : "";
    const advisories = advisoriesBehind(pkg, answer.vulnerabilities);
    const acceptance = acceptanceOf(severity, advisories, accepted);

    findings.push({
      id: `AUTO-NPM-${pkg}`,
      title: `Vulnerable dependency detected: ${pkg}`,
      domain: "dependency-supply-chain",
      severity,
      cvss: "n/a",
      likelihood:
        severity === "critical" || severity === "high" ? "high" : "medium",
      impact: severity === "critical" ? "critical" : severity,
      businessRisk:
        "Known vulnerable dependency may expose runtime or tooling attack surface.",
      // Accepted by the list alone. The gate judges the severity and the dates.
      status: acceptance ? "accepted" : "open",
      ...(acceptance && { exception: acceptance }),
      advisories,
      owner: "backend-security",
      source: "npm_audit_production",
      owaspAsvsRef: "V14.2",
      owaspTop10Ref: "A06",
      nistSsdfRef: "RV.1",
      cweRef: cveOrGhsa || "n/a",
      affectedAssets: "Application runtime and dependency chain",
      entryPoints: "Dependency tree",
      evidenceRefs: [path.relative(ROOT, auditRawPath)],
      reproSteps: "Run npm audit --production --json",
      targetFixVersion:
        severity === "critical" || severity === "high"
          ? "next-patch"
          : "backlog",
      slaDueDate: computeSlaDue(severity, nowIso),
      verifiedDate: "",
      notes: "Generated by security delta automation.",
    });
  }

  return {
    command: `npm ${AUDIT_ARGS.join(" ")}`,
    exitCode: result.status ?? 1,
    vulnerabilitiesCount: findings.length,
    findings,
  };
};

const readText = async (relativePath) => {
  const fullPath = path.join(ROOT, relativePath);
  const text = await fs.readFile(fullPath, "utf8");
  return { fullPath, text };
};

const hasRegex = (text, regex) => regex.test(text);

const buildStaticFinding = ({
  id,
  title,
  severity,
  description,
  evidenceRefs,
  owaspAsvsRef,
  owaspTop10Ref,
  nistSsdfRef,
  cweRef = "n/a",
  nowIso,
}) => ({
  id,
  title,
  domain: "configuration-hardening",
  severity,
  cvss: "n/a",
  likelihood:
    severity === "high" || severity === "critical" ? "high" : "medium",
  impact: severity,
  businessRisk: description,
  status: "open",
  owner: "backend-security",
  source: "static_guardrail_scan",
  owaspAsvsRef,
  owaspTop10Ref,
  nistSsdfRef,
  cweRef,
  affectedAssets: "Backend runtime and API surface",
  entryPoints: "Configuration and middleware",
  evidenceRefs,
  reproSteps: "Run node scripts/security/security-delta-check.mjs",
  targetFixVersion:
    severity === "high" || severity === "critical" ? "next-patch" : "backlog",
  slaDueDate: computeSlaDue(severity, nowIso),
  verifiedDate: "",
  notes: "Generated by static guardrail checks.",
});

const runStaticChecks = async (nowIso) => {
  const findings = [];
  const rules = [];

  const pipeline = await readText(PIPELINE_PATH);
  const dbConfig = await readText("src/config/db.ts");
  const sequelizeConfig = await readText("src/config/config.cjs");

  const ruleTls = {
    id: "CFG-TLS-001",
    passed:
      !hasRegex(dbConfig.text, /rejectUnauthorized\s*:\s*false/) &&
      !hasRegex(sequelizeConfig.text, /rejectUnauthorized\s*:\s*false/),
  };
  rules.push(ruleTls);
  if (!ruleTls.passed) {
    findings.push(
      buildStaticFinding({
        id: "AUTO-CFG-TLS-001",
        title: "Database TLS verification disabled in configuration",
        severity: "high",
        description:
          "TLS certificate validation should not be hard-coded to false.",
        evidenceRefs: ["src/config/db.ts", "src/config/config.cjs"],
        owaspAsvsRef: "V9",
        owaspTop10Ref: "A02",
        nistSsdfRef: "PW.4",
        cweRef: "CWE-295",
        nowIso,
      }),
    );
  }

  const { defaults, failure } = readEnvDefaults(
    path.join(ROOT, "src/config/zodEnv.ts"),
  );
  if (failure !== undefined) {
    // High, so the gate trips: a default that was not read is not known to be safe (#510).
    findings.push(
      buildStaticFinding({
        id: "AUTO-CFG-ENV-001",
        title: "The defaults of the settings cannot be read",
        severity: "high",
        description: `src/config/zodEnv.ts did not load in scripts/security/env-defaults-rule.mjs, so two rules checked nothing: ${failure}`,
        evidenceRefs: [
          "src/config/zodEnv.ts",
          "scripts/security/env-defaults-rule.mjs",
        ],
        owaspAsvsRef: "V14",
        owaspTop10Ref: "A05",
        nistSsdfRef: "PW.8",
        nowIso,
      }),
    );
  }

  const ruleSwaggerDefault = {
    id: "CFG-SWAGGER-001",
    passed: defaults?.SWAGGER_REQUIRE_AUTH === true,
  };
  rules.push(ruleSwaggerDefault);
  if (defaults && !ruleSwaggerDefault.passed) {
    findings.push(
      buildStaticFinding({
        id: "AUTO-CFG-SWAGGER-001",
        title: "Swagger auth guard default is not hardened",
        severity: "high",
        description: "Swagger docs should require authentication by default.",
        evidenceRefs: ["src/config/zodEnv.ts", "src/server.ts"],
        owaspAsvsRef: "V14",
        owaspTop10Ref: "A05",
        nistSsdfRef: "PW.6",
        nowIso,
      }),
    );
  }

  const ruleRateLimitDefault = {
    id: "CFG-RATE-LIMIT-001",
    passed: defaults?.DISABLE_RATE_LIMITING === false,
  };
  rules.push(ruleRateLimitDefault);
  if (defaults && !ruleRateLimitDefault.passed) {
    findings.push(
      buildStaticFinding({
        id: "AUTO-CFG-RATE-LIMIT-001",
        title: "Rate limiting can be disabled by insecure default",
        severity: "high",
        description:
          "DISABLE_RATE_LIMITING should default to false to prevent accidental abuse exposure.",
        evidenceRefs: [
          "src/config/zodEnv.ts",
          "src/shared/middleware/rate-limiter.ts",
        ],
        owaspAsvsRef: "V7",
        owaspTop10Ref: "A04",
        nistSsdfRef: "PW.6",
        nowIso,
      }),
    );
  }

  // The CORS options live in mountHttpPipeline (ADR-0061). Every router file under src/
  // is searched for PATCH routes, so a new one is seen without editing this list (#260).
  const routerPaths = (
    await fs.readdir(path.join(ROOT, "src"), { recursive: true })
  )
    .filter((p) => /(^|[/.])router\.ts$/.test(p))
    .map((p) => path.posix.join("src", p.split(path.sep).join("/")))
    .sort();
  const routerTexts = await Promise.all(
    routerPaths.map(async (p) => ({ path: p, text: (await readText(p)).text })),
  );
  const corsRule = evaluateCorsMethodsRule({
    pipelineText: pipeline.text,
    routerTexts,
  });
  const ruleCorsPatch = {
    id: "CFG-CORS-001",
    passed: corsRule.status === "pass",
  };
  rules.push(ruleCorsPatch);
  if (corsRule.status === "missing-patch") {
    findings.push(
      buildStaticFinding({
        id: "AUTO-CFG-CORS-001",
        title: "CORS allow-methods omits PATCH while PATCH routes exist",
        severity: "medium",
        description:
          "Browser clients may bypass intended route behavior and create security/control inconsistencies.",
        evidenceRefs: [PIPELINE_PATH, ...corsRule.patchRouteFiles],
        owaspAsvsRef: "V14",
        owaspTop10Ref: "A05",
        nistSsdfRef: "RV.1",
        nowIso,
      }),
    );
  }
  if (corsRule.status === "no-methods-list") {
    // High, so the gate trips: a rule that cannot see the list reports nothing true
    // about it, and a medium here went unread for weeks (#260).
    findings.push(
      buildStaticFinding({
        id: "AUTO-CFG-CORS-002",
        title: "The CORS rule cannot find the allow-methods list",
        severity: "high",
        description: `No \`methods: [...]\` list in ${PIPELINE_PATH}. If the CORS options moved, point PIPELINE_PATH in scripts/security/security-delta-check.mjs at their new file.`,
        evidenceRefs: [
          PIPELINE_PATH,
          "scripts/security/security-delta-check.mjs",
        ],
        owaspAsvsRef: "V14",
        owaspTop10Ref: "A05",
        nistSsdfRef: "RV.1",
        nowIso,
      }),
    );
  }

  const authSchema = await readText(
    "src/features/shared/auth/infrastructure/http/schema.zod.ts",
  );
  const updateUseCase = await readText(
    "src/features/shared/auth/application/use-cases/UpdateProfile.ts",
  );

  const rulePrivilegedRoleInput = {
    id: "AUTHZ-ROLE-001",
    passed:
      !/role\s*:\s*zRoleEnum\.optional\(\)/.test(authSchema.text) &&
      !/if \(input\.role/.test(updateUseCase.text),
  };
  rules.push(rulePrivilegedRoleInput);
  if (!rulePrivilegedRoleInput.passed) {
    findings.push(
      buildStaticFinding({
        id: "AUTO-AUTHZ-ROLE-001",
        title: "User profile update flow still accepts privileged role input",
        severity: "high",
        description:
          "Role should be excluded from user-controlled profile update DTOs to prevent future escalation regressions.",
        evidenceRefs: [
          "src/features/shared/auth/infrastructure/http/schema.zod.ts",
          "src/features/shared/auth/application/use-cases/UpdateProfile.ts",
        ],
        owaspAsvsRef: "V4",
        owaspTop10Ref: "A01",
        nistSsdfRef: "PW.5",
        cweRef: "CWE-266",
        nowIso,
      }),
    );
  }

  return {
    rules,
    findings,
  };
};

const countBySeverity = (findings) =>
  findings.reduce(
    (acc, finding) => {
      const severity = normalizeSeverity(finding.severity);
      acc[severity] = (acc[severity] ?? 0) + 1;
      return acc;
    },
    { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
  );

const main = async () => {
  const { output, auditRaw, accepted } = parseArgs();
  const nowIso = new Date().toISOString();

  await fs.mkdir(path.dirname(output), { recursive: true });
  // A run that fails must not leave an earlier run's answer to be read as its own.
  await fs.rm(output, { force: true });
  await fs.rm(path.join(path.dirname(output), GATE_RESULT), { force: true });

  const acceptedList = await readAcceptedList(accepted);
  const npmAudit = await runNpmAudit(auditRaw, nowIso, acceptedList);
  const staticChecks = await runStaticChecks(nowIso);

  const findings = [...npmAudit.findings, ...staticChecks.findings];
  const severityCounts = countBySeverity(findings);
  const acceptedCount = findings.filter((f) => f.status === "accepted").length;

  const report = {
    schemaVersion: "1.0.0",
    generatedAtUtc: nowIso,
    baseline: {
      asvs: "v4 L2",
      top10: "OWASP Top 10 2021",
      ssdf: "NIST SP 800-218",
    },
    checks: {
      npmAudit,
      staticGuardrails: {
        executed: true,
        rules: staticChecks.rules,
        findingsCount: staticChecks.findings.length,
      },
    },
    findings,
    summary: {
      totalFindings: findings.length,
      severityCounts,
      accepted: acceptedCount,
      // Accepted ones included: whether an acceptance holds is the gate's to say.
      unresolvedHighCritical:
        (severityCounts.critical ?? 0) + (severityCounts.high ?? 0),
    },
    artifacts: {
      npmAuditRaw: path.relative(ROOT, auditRaw),
    },
  };

  await fs.writeFile(output, JSON.stringify(report, null, 2), "utf8");

  console.log("[security:delta] Security delta check complete");
  console.log(`[security:delta] Output: ${path.relative(ROOT, output)}`);
  console.log(
    `[security:delta] Findings total=${report.summary.totalFindings} critical=${severityCounts.critical} high=${severityCounts.high} medium=${severityCounts.medium} low=${severityCounts.low} accepted=${acceptedCount}`,
  );
};

main().catch((error) => {
  console.error(`[security:delta] ${error.message}`);
  process.exit(1);
});
