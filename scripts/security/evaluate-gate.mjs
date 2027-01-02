#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();

const defaults = {
  input: path.join(ROOT, "tmp/security/security-delta-report.json"),
  policy: path.join(ROOT, "docs/reference/security/ci-gate-policy.json"),
  output: path.join(ROOT, "tmp/security/security-gate-result.json"),
};

const parseArgs = () => {
  const args = process.argv.slice(2);
  const out = { ...defaults };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--input") {
      out.input = path.resolve(ROOT, args[i + 1]);
      i += 1;
    } else if (arg === "--policy") {
      out.policy = path.resolve(ROOT, args[i + 1]);
      i += 1;
    } else if (arg === "--output") {
      out.output = path.resolve(ROOT, args[i + 1]);
      i += 1;
    }
  }

  return out;
};

const readJson = async (filePath) => {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
};

const normalize = (v) =>
  String(v ?? "")
    .trim()
    .toLowerCase();

const parseDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

const addDays = (date, days) => {
  const later = new Date(date);
  later.setUTCDate(later.getUTCDate() + days);
  return later;
};

/** Why an exception does not hold by its dates, or null when it does. */
const whyExpiryInvalid = (exception, acceptedPolicy, now) => {
  const expiresAt = parseDate(exception.expiresAtUtc);
  if (!expiresAt) return "missing or invalid expiresAtUtc";
  if (expiresAt <= now) return "exception is expired";

  const maxDays = Number(acceptedPolicy.maxExpiryDays ?? 0);
  if (maxDays > 0) {
    const approvedAt = parseDate(exception.approvedAtUtc);
    if (!approvedAt) return "missing or invalid approvedAtUtc";
    // From the approval, or one for too long would start to hold as its end came near. From
    // now as well, or an approval dated ahead would buy more.
    if ([approvedAt, now].some((from) => expiresAt > addDays(from, maxDays))) {
      return `exception expiry exceeds max ${maxDays} days`;
    }
  }
  return null;
};

/** Why the acceptance of a finding does not hold, or null when it does. */
const whyAcceptanceInvalid = (finding, policy, now) => {
  const acceptedPolicy = policy.acceptedRisk ?? {};
  if (!acceptedPolicy.requireException) return null;

  // One for each advisory behind the finding (#586). All of them must hold.
  const exceptions = [finding.exception].flat();
  if (
    exceptions.length === 0 ||
    exceptions.some((one) => !one || typeof one !== "object")
  ) {
    return "missing exception metadata";
  }

  const severity = normalize(finding.severity);
  const allowed = (acceptedPolicy.allowedSeverities ?? []).map(normalize);
  if (allowed.length > 0 && !allowed.includes(severity)) {
    return `severity ${severity} not allowed for accepted risk`;
  }

  if (!acceptedPolicy.requireFutureExpiry) return null;
  for (const exception of exceptions) {
    const why = whyExpiryInvalid(exception, acceptedPolicy, now);
    if (why) {
      return exception.advisory ? `${exception.advisory}: ${why}` : why;
    }
  }
  return null;
};

// Without one of these the gate would pass while it judged nothing (#506).
const requirePolicyList = (policy, name) => {
  const list = policy[name];
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error(`Nothing was judged: the policy has no list \`${name}\``);
  }
  return new Set(list.map(normalize));
};

const evaluate = (deltaReport, policy) => {
  const { findings } = deltaReport;
  if (!Array.isArray(findings)) {
    throw new Error("Nothing was judged: the report has no list `findings`");
  }
  const failOn = requirePolicyList(policy, "failOnSeverities");
  const knownSeverities = requirePolicyList(policy, "severityOrder");
  const openStatuses = new Set((policy.openStatuses ?? []).map(normalize));
  const resolvedStatuses = new Set(
    (policy.resolvedStatuses ?? []).map(normalize),
  );
  const acceptedStatus = normalize(policy.acceptedStatus ?? "accepted");
  const mediumLowRequiredFields = policy.mediumLowBacklog?.requiredFields ?? [
    "targetFixVersion",
    "slaDueDate",
  ];

  const now = new Date();
  const blockingFindings = [];
  const backlogWarnings = [];

  for (const finding of findings) {
    const severity = normalize(finding.severity);
    const status = normalize(finding.status || "open");

    if (!knownSeverities.has(severity)) {
      blockingFindings.push({
        id: finding.id,
        severity,
        status,
        reason: "severity the policy does not know",
      });
      continue;
    }

    if (failOn.has(severity)) {
      if (resolvedStatuses.has(status)) continue;

      if (status === acceptedStatus) {
        const why = whyAcceptanceInvalid(finding, policy, now);
        if (why) {
          blockingFindings.push({
            id: finding.id,
            severity,
            status,
            reason: `accepted risk invalid: ${why}`,
          });
        }
        continue;
      }

      blockingFindings.push({
        id: finding.id,
        severity,
        status,
        // What an entry in accepted-findings.json would have to name.
        ...(finding.advisories && {
          advisories: finding.advisories.map(
            (a) => `${a.id ?? "unnamed"}:${a.severity}`,
          ),
        }),
        reason: openStatuses.has(status)
          ? "unresolved high/critical finding"
          : "high/critical finding with a status the policy does not know",
      });
    }

    if (severity === "medium" || severity === "low") {
      const why =
        status === acceptedStatus
          ? whyAcceptanceInvalid(finding, policy, now)
          : null;
      if (why) {
        backlogWarnings.push({
          id: finding.id,
          severity,
          reason: `accepted risk invalid: ${why}`,
        });
      }

      const missing = mediumLowRequiredFields.filter(
        (field) => finding[field] === undefined || finding[field] === "",
      );
      if (missing.length > 0) {
        backlogWarnings.push({
          id: finding.id,
          severity,
          missing,
          reason: "medium/low finding missing backlog tracking fields",
        });
      }
    }
  }

  const passed = blockingFindings.length === 0;

  return {
    passed,
    gateMode: policy.mode ?? "soft",
    evaluatedAtUtc: new Date().toISOString(),
    totals: {
      findings: findings.length,
      blocking: blockingFindings.length,
      backlogWarnings: backlogWarnings.length,
    },
    blockingFindings,
    backlogWarnings,
  };
};

const main = async () => {
  const { input, policy, output } = parseArgs();
  // A run that fails must not leave an earlier run's result to be read as its own.
  await fs.rm(output, { force: true });

  const [deltaReport, gatePolicy] = await Promise.all([
    readJson(input),
    readJson(policy),
  ]);

  const result = evaluate(deltaReport, gatePolicy);

  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, JSON.stringify(result, null, 2), "utf8");

  console.log("[security:gate] Gate evaluation complete");
  console.log(`[security:gate] Output: ${path.relative(ROOT, output)}`);
  console.log(
    `[security:gate] passed=${result.passed} blocking=${result.totals.blocking} backlogWarnings=${result.totals.backlogWarnings}`,
  );

  for (const warning of result.backlogWarnings) {
    console.error(
      `[security:gate] WARN: ${warning.id} severity=${warning.severity} reason=${warning.reason}`,
    );
  }
  if (!result.passed) {
    for (const blocked of result.blockingFindings) {
      const advisories = blocked.advisories
        ? ` advisories=${blocked.advisories.join(",")}`
        : "";
      console.error(
        `[security:gate] BLOCK: ${blocked.id} severity=${blocked.severity} status=${blocked.status}${advisories} reason=${blocked.reason}`,
      );
    }
    process.exit(1);
  }
};

main().catch((error) => {
  console.error(`[security:gate] ${error.message}`);
  process.exit(1);
});
