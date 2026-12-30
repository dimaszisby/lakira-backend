import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Removes the example domain (metrics, their logs, settings, categories and charts) from a
 * fork, so that what is left is the base and passes every gate (#562, ADR-0156).
 *
 * Usage, in a fork that is renamed and committed:
 *   npm ci
 *   node scripts/remove-example-domain.mjs
 *
 * It deletes the files `EXAMPLE_PATHS` names, takes the lines between `example-domain:start`
 * and `example-domain:end` out of the files the base shares with the example, adds the
 * migration that drops the example's tables (ADR-0128), regenerates the API description and
 * formats what it changed. It changes nothing when it refuses. It stays in the fork, where a
 * second run finds nothing left to remove: the fork's own CI runs it.
 */

const TEMPLATE_PACKAGE = "lakira-backend";

/**
 * Every file and folder that is the example's alone. Lines of the example in any other file
 * stand between the two comments. `remove-example-domain.test.ts` fails when an entry here is
 * gone, and when a file that stays imports one of these.
 */
export const EXAMPLE_PATHS = [
  "src/features/public/analytics",
  "src/features/public/metric",
  "src/features/public/metric-category",
  "src/features/public/metric-log",
  "src/features/public/metric-settings",
  "src/composition/metric-log.ts",
  "src/shared/application/ports/VisualizationInvalidationPort.ts",
  "src/shared/constants/metric-constraints.ts",
  "src/types/db/metric-log.types.ts",
  "src/types/db/metric-settings.types.ts",
  "src/types/db/metric.types.ts",
  "src/types/domain/metric-log.domain.ts",
  "src/types/domain/metric-settings.domain.ts",
  "scripts/measure-redis-pattern-delete.ts",
  "scripts/templates/drop-example-domain.cjs",
  "__tests__/integration/api/analytics-caching.test.ts",
  "__tests__/integration/api/analytics.test.ts",
  "__tests__/integration/api/cache-unwell-redis.test.ts",
  "__tests__/integration/api/journeys/onboarding.integration.test.ts",
  "__tests__/integration/api/list-cursors.test.ts",
  "__tests__/integration/api/metric-category-list-cache.test.ts",
  "__tests__/integration/api/metric-category.test.ts",
  "__tests__/integration/api/metric-list-goal-type.test.ts",
  "__tests__/integration/api/metric-log-stats.test.ts",
  "__tests__/integration/api/metric-log.test.ts",
  "__tests__/integration/api/metric-of-a-colleague.test.ts",
  "__tests__/integration/api/metric-settings.test.ts",
  "__tests__/integration/api/metric.test.ts",
  "__tests__/integration/api/names-in-any-alphabet.test.ts",
  "__tests__/integration/api/names-unique-per-organization.test.ts",
  "__tests__/integration/features/analytics",
  "__tests__/integration/features/metric",
  "__tests__/integration/features/metric-category",
  "__tests__/integration/features/metric-log",
  "__tests__/integration/features/metric-settings",
  "__tests__/integration/migrations/clear-deleted-categories-from-metrics.test.ts",
  "__tests__/integration/migrations/drop-example-domain.test.ts",
  "__tests__/integration/migrations/metric-settings-display-text-length.test.ts",
  "__tests__/unit/composition/metric-log.test.ts",
  "__tests__/unit/constants/metric-category-rules.test.ts",
  "__tests__/unit/factories/metric-settings.ts",
  "__tests__/unit/features/analytics",
  "__tests__/unit/features/metric",
  "__tests__/unit/features/metric-category",
  "__tests__/unit/features/metric-log",
  "__tests__/unit/features/metric-settings",
  "__tests__/unit/lib/openapi-dashboard-item.test.ts",
  "__tests__/unit/remove-example-domain.test.ts",
];

const DROP_MIGRATION_TEMPLATE = "scripts/templates/drop-example-domain.cjs";
const MIGRATIONS_DIR = "src/migrations";
const DROP_MIGRATION_SUFFIX = "-drop-example-domain.cjs";

const MARKER = /^\s*(?:\/\/|#) example-domain:(start|end)$/;
// A comment that means to be one, and that `MARKER` would pass over in silence.
const LOOKS_LIKE_MARKER = /^\W*example-domain\s*:/i;

/**
 * The source without the example's lines, its comments included.
 *
 * @param {string} source
 * @param {string} file named in an error
 */
export const stripExample = (source, file) => {
  /** @type {string[]} */
  const kept = [];
  let openedAt = 0;
  for (const [index, line] of source.split("\n").entries()) {
    const at = `${file}:${index + 1}`;
    const marker = MARKER.exec(line)?.[1];
    if (!marker && LOOKS_LIKE_MARKER.test(line)) {
      throw new Error(`${at}: not a marker this script reads: ${line.trim()}`);
    }
    if (marker === "start") {
      if (openedAt) {
        throw new Error(
          `${at}: a second start, before the end of line ${openedAt}'s`,
        );
      }
      openedAt = index + 1;
    } else if (marker === "end") {
      if (!openedAt) throw new Error(`${at}: an end with no start`);
      openedAt = 0;
    } else if (!openedAt) {
      kept.push(line);
    }
  }
  if (openedAt) throw new Error(`${file}:${openedAt}: a start with no end`);
  return kept.join("\n");
};

/**
 * @param {string} file
 * @param {readonly string[]} parents
 */
export const isUnder = (file, parents) =>
  parents.some((parent) => file === parent || file.startsWith(`${parent}/`));

/**
 * @param {string} root
 * @param {string[]} args
 */
const git = (root, args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" });

/**
 * Every file of the project, one git ignores aside.
 *
 * @param {string} root
 */
export const projectFiles = (root) =>
  git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
    .split("\0")
    .filter((file) => file !== "" && fs.existsSync(path.join(root, file)));

/**
 * The shared files, each with its source less the example's lines. A document may show the
 * comments, and so may this script, so neither is read.
 *
 * @param {string} root
 * @returns {Map<string, string>}
 */
export const strippedFiles = (root) => {
  const stripped = new Map();
  for (const file of projectFiles(root)) {
    if (
      file.endsWith(".md") ||
      file === "scripts/remove-example-domain.mjs" ||
      isUnder(file, EXAMPLE_PATHS)
    ) {
      continue;
    }
    const source = fs.readFileSync(path.join(root, file), "utf8");
    if (!source.includes("example-domain:")) continue;
    const kept = stripExample(source, file);
    if (kept !== source) stripped.set(file, kept);
  }
  return stripped;
};

/**
 * A name that sorts, and so runs, after every migration there is. None when a fork already
 * copied the migration by hand, as the tutorial once said: a second one finds no table.
 *
 * @param {string[]} existing
 */
export const dropMigrationName = (existing, now = new Date()) => {
  if (existing.some((name) => name.endsWith(DROP_MIGRATION_SUFFIX)))
    return null;
  const stamp = Number(now.toISOString().replace(/\D/g, "").slice(0, 14));
  const last = Math.max(
    0,
    ...existing.map((name) => Number(/^\d{14}/.exec(name)?.[0] ?? 0)),
  );
  return `${Math.max(stamp, last + 1)}${DROP_MIGRATION_SUFFIX}`;
};

const UNDO =
  "To undo this before you commit it, run git restore . and delete the new migration.";

const LEFT_TO_WRITE = `Left for you to write:
  - README.md and docs/explanation/product-requirements.md, which describe the example
  - your own domain: docs/tutorials/fork-and-rebrand.md, step 4, says where to start

Look at the change with git status and git diff, commit it, then run the gates.
${UNDO}`;

/** @param {string} root */
const removeExample = (root) => {
  /** @param {string} reason */
  const refuse = (reason) => {
    throw new Error(`${reason} Nothing was changed.`);
  };
  /** @param {string} file */
  const inRoot = (file) => path.join(root, file);

  const { name } = JSON.parse(fs.readFileSync(inRoot("package.json"), "utf8"));
  if (name === TEMPLATE_PACKAGE) {
    refuse(
      `This is ${TEMPLATE_PACKAGE} itself, or a fork not renamed yet: run scripts/bootstrap-fork.sh first.`,
    );
  }
  if (!fs.existsSync(inRoot(".git"))) {
    refuse("This is not a git repository, so nothing could be undone.");
  }

  // Read whole before anything is written, so a broken pair of comments changes nothing.
  const stripped = strippedFiles(root);
  const present = EXAMPLE_PATHS.filter((file) => fs.existsSync(inRoot(file)));
  if (stripped.size === 0 && present.length === 0) {
    console.log("The example domain is gone: there is nothing left to remove.");
    return;
  }
  if (git(root, ["status", "--porcelain"]).trim() !== "") {
    refuse(
      "There are uncommitted changes: commit them first, so git can undo this.",
    );
  }
  if (!fs.existsSync(inRoot("node_modules/.bin/prettier"))) {
    refuse("The dependencies are not installed: run npm ci first.");
  }

  const shared = [...stripped.keys()];
  const dropName = dropMigrationName(fs.readdirSync(inRoot(MIGRATIONS_DIR)));
  if (dropName && present.includes(DROP_MIGRATION_TEMPLATE)) {
    const migration = `${MIGRATIONS_DIR}/${dropName}`;
    fs.copyFileSync(inRoot(DROP_MIGRATION_TEMPLATE), inRoot(migration));
    console.log(`Added ${migration}, which drops the example's tables.`);
  }
  for (const file of present) fs.rmSync(inRoot(file), { recursive: true });
  for (const [file, source] of stripped) {
    fs.writeFileSync(inRoot(file), source);
  }
  console.log(
    `Deleted ${present.length} files and folders, and took the example's lines out of ${shared.length} files.`,
  );

  try {
    execFileSync(
      "node_modules/.bin/prettier",
      ["--write", "--ignore-unknown", "--log-level", "warn", ...shared],
      { cwd: root, stdio: "inherit" },
    );
    execFileSync("npm", ["run", "--silent", "docs:openapi:generate"], {
      cwd: root,
      stdio: "inherit",
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Stopped half-way: ${reason}\n${UNDO}`, { cause: error });
  }
  console.log(`Regenerated the API description.\n\n${LEFT_TO_WRITE}`);
};

const thisFile = fileURLToPath(import.meta.url);
const [, started] = process.argv;
if (
  started &&
  fs.existsSync(started) &&
  fs.realpathSync(started) === fs.realpathSync(thisFile)
) {
  try {
    removeExample(path.join(path.dirname(thisFile), ".."));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
