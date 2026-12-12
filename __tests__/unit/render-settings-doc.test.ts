import fs from "fs";
import path from "path";

/**
 * #272, #319: the staging service's platform settings are kept in
 * `docs/reference/environments.md` as a table, and this holds the table to the repo.
 * Render reads none of it, so a setting that drifts from the code it names is caught
 * here or not at all (ADR-0090).
 */
const ROOT = path.resolve(__dirname, "../..");
const PAGE = fs.readFileSync(
  path.join(ROOT, "docs/reference/environments.md"),
  "utf-8",
);
const SCRIPTS: Record<string, string> = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"),
).scripts;
const CI = fs.readFileSync(
  path.join(ROOT, ".github/workflows/backend-ci.yml"),
  "utf-8",
);

/** The rows of the table under the "Render settings on the staging web service" line. */
const settings = (): Map<string, string> => {
  const lines = PAGE.split("\n");
  const start = lines.findIndex((line) =>
    line.startsWith("Render settings on the staging web service"),
  );
  const rows = new Map<string, string>();
  if (start === -1) return rows;
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("|")) {
      // The lead-in may wrap; the table ends at the first line after it.
      if (rows.size) break;
      continue;
    }
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length < 2 || /^-+$/.test(cells[0]) || cells[0] === "Setting") {
      continue;
    }
    rows.set(cells[0].replace(/\*/g, ""), cells[1]);
  }
  return rows;
};

/** The body of one top-level job of backend-ci.yml. */
const jobBlock = (name: string): string => {
  const lines = CI.split("\n");
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}[A-Za-z0-9_-]+:\s*$/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
};

describe("Render settings in environments.md (#272)", () => {
  it("keeps Auto-Deploy off, so only CI deploys staging", () => {
    expect(settings().get("Auto-Deploy")).toBe("Off");
  });

  it("starts staging with a script that exists and runs no migration", () => {
    const start = settings().get("Start Command") ?? "";
    const script = /^`npm run ([\w:-]+)`$/.exec(start)?.[1];
    expect(script).toBeDefined();
    expect(SCRIPTS[script as string]).toBeDefined();
    expect(SCRIPTS[script as string]).not.toMatch(/migrate|sequelize/);
  });

  it("deploys the branch CI deploys staging from", () => {
    const branch = /^`([\w/-]+)`$/.exec(settings().get("Branch") ?? "")?.[1];
    expect(branch).toBeDefined();
    expect(jobBlock("deploy_staging")).toContain(
      `if: github.ref == 'refs/heads/${branch}'`,
    );
  });

  it("names the Node major that .nvmrc pins", () => {
    const major = fs
      .readFileSync(path.join(ROOT, ".nvmrc"), "utf-8")
      .trim()
      .replace(/^v/, "")
      .split(".")[0];
    expect(settings().get("`NODE_VERSION`")).toMatch(
      new RegExp(`^\`${major}\``),
    );
  });

  it.each([
    "deploy_staging",
    "smoke_staging",
    "deploy_production",
    "smoke_production",
  ])("names every secret %s reads", (job) => {
    const names = [...jobBlock(job).matchAll(/secrets\.([A-Z0-9_]+)/g)].map(
      (match) => match[1],
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(PAGE).toContain(`\`${name}\``);
    }
  });
});
