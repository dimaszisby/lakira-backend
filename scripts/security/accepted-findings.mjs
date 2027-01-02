// Which findings of `npm audit` were accepted, by whom and until when (#586, ADR-0163). An entry
// covers one advisory in one package, so a new hole in the same package still blocks. What cannot
// be matched counts as not accepted. This matches only: evaluate-gate.mjs judges the severity and
// the dates. Pure, like npm-audit-scan.mjs beside it: security-delta-check.mjs reads the file.

const SEVERITIES = ["critical", "high", "medium", "low", "info"];
const ADVISORY = /^GHSA(-[0-9a-z]{4}){3}$/;
const TEXT_FIELDS = [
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
const DATE_FIELDS = ["approvedAtUtc", "reviewAtUtc", "expiresAtUtc"];

/** npm says "moderate". A severity nobody knows stays as it is, and the gate blocks it (#506). */
export const normalizeSeverity = (value) => {
  const severity = String(value ?? "unknown").toLowerCase();
  return severity === "moderate" ? "medium" : severity;
};

const isDate = (value) => {
  const date = new Date(`${value}T00:00:00Z`);
  // 2027-02-30 is read as a day in March.
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};

const whyNotAnEntry = (entry) => {
  if (typeof entry !== "object" || entry === null) return "is no object";
  const missing = TEXT_FIELDS.find(
    (field) => typeof entry[field] !== "string" || entry[field].trim() === "",
  );
  if (missing) return `has no \`${missing}\``;
  if (!ADVISORY.test(entry.advisory)) {
    return "has an `advisory` that is no GHSA id";
  }
  if (!SEVERITIES.includes(entry.severity)) {
    return `has a \`severity\` that is none of ${SEVERITIES.join(", ")}`;
  }
  const notADate = DATE_FIELDS.find((field) => !isDate(entry[field]));
  return notADate ? `has a \`${notADate}\` that is no YYYY-MM-DD date` : null;
};

/**
 * @param {string} text the list, as it is in the file
 * @returns {object[]} its entries
 * @throws when one is incomplete: a list nobody can read accepts nothing, and says so
 */
export const readAcceptedFindings = (text) => {
  const refuse = (why) => {
    throw new Error(`The list of accepted findings cannot be used: ${why}.`);
  };

  let entries;
  try {
    entries = JSON.parse(text);
  } catch {
    refuse("it is not JSON");
  }
  if (!Array.isArray(entries)) refuse("it is no list");

  const seen = new Set();
  entries.forEach((entry, i) => {
    const why = whyNotAnEntry(entry);
    if (why) refuse(`entry ${i + 1} ${why}`);
    const key = `${entry.advisory} ${entry.package}`;
    if (seen.has(key)) refuse(`${entry.advisory} is there twice`);
    seen.add(key);
  });
  return entries;
};

/**
 * The advisories behind a package's finding, its own and those of the packages it gets them from.
 * One that npm does not name has the id null, which no entry matches.
 *
 * @param {string} pkg
 * @param {Record<string, { via?: unknown[] }>} vulnerabilities as `npm audit --json` lists them
 * @returns {{ id: string | null, package: string, severity: string }[]}
 */
export const advisoriesBehind = (pkg, vulnerabilities) => {
  const found = new Map();
  const visited = new Set();

  const visit = (name) => {
    if (visited.has(name)) return;
    visited.add(name);
    const via = vulnerabilities[name]?.via;
    if (!Array.isArray(via)) {
      found.set(name, { id: null, package: name, severity: "unknown" });
      return;
    }
    for (const source of via) {
      if (typeof source === "string") {
        visit(source);
        continue;
      }
      const id = /GHSA(-[0-9a-z]{4}){3}/.exec(source?.url)?.[0] ?? null;
      const advisory = {
        id,
        package: source?.name ?? name,
        severity: normalizeSeverity(source?.severity),
      };
      found.set(JSON.stringify(advisory), advisory);
    }
  };

  visit(pkg);
  return [...found.values()];
};

/** Lower is worse. An unknown severity is worse than all. */
const rank = (severity) => SEVERITIES.indexOf(severity);

/**
 * The entries that accept a finding: one for each advisory as severe as the finding, approved at
 * that severity or a worse one. A lesser advisory of the same package does not make it that severe.
 *
 * @returns {object[] | null} null when one is missing
 */
export const acceptanceOf = (severity, advisories, entries) => {
  const decisive = advisories.filter(
    (advisory) => rank(advisory.severity) <= rank(severity),
  );
  const matches = decisive.map((advisory) =>
    entries.find(
      (entry) =>
        entry.advisory === advisory.id &&
        entry.package === advisory.package &&
        rank(advisory.severity) >= rank(entry.severity),
    ),
  );
  return matches.length > 0 && matches.every(Boolean) ? matches : null;
};
