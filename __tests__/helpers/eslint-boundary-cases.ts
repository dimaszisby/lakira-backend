import { execFileSync } from "child_process";
import path from "path";
import {
  BOUNDARY_RULES,
  type BoundaryRule,
} from "./eslint-boundary-rule-names.js";

/**
 * ADR-0044 decision 6: every boundary rule must be seen to reject before it is trusted. Each
 * rule once was, by hand, in one spelling only, and the other spelling went unnoticed
 * (SaaS-readiness caveat C4, audit-2026-09-29). This keeps them seen, in both spellings.
 *
 * The cases are split across five `feature-boundaries*.lint.test.ts` files so Jest's workers
 * can share them (#286, ADR-0094); these are their helpers.
 *
 * It runs the repository's own ESLint config through the CLI, with each case as one import line of
 * a synthetic file linted under a real feature file's path. The CLI rather than the Node API
 * because eslint.config.mjs is ESM, which Jest cannot load in-process here.
 */
export const ROOT = path.resolve(__dirname, "../..");
export const ESLINT_BIN = path.join(ROOT, "node_modules/eslint/bin/eslint.js");

// An ordinary feature file (metric-log), and one in the frozen model exception.
export const FEATURE_FILE =
  "src/features/public/metric-log/application/use-cases/CreateMetricLog.ts";
export const INFRASTRUCTURE_FILE =
  "src/features/public/metric-log/infrastructure/http/controller.ts";
export const MODEL_FILE =
  "src/features/public/metric-log/infrastructure/persistence/models/metric-log.sequelize.ts";

/**
 * One import, and whether it must be refused. `rule` names the rule that must be among those
 * that refuse it: without it, a rule could be deleted while the allowlist behind it still
 * refused the same line, and its cases passed (#424 K41).
 */
export type Case = { spec: string; rejected: boolean; rule?: BoundaryRule };

type Report = { line: number; message: string };

const reports = (
  filePath: string,
  source: string,
  ruleId: string | string[],
): Report[] => {
  const ruleIds = ([] as string[]).concat(ruleId);
  let output: string;
  try {
    output = execFileSync(
      process.execPath,
      [
        ESLINT_BIN,
        "--stdin",
        "--stdin-filename",
        filePath,
        // With the type-aware `project` set, typescript-eslint parses the file on disk, not the
        // stdin text, so every case would be judged against the real file. This rule needs no
        // type information.
        "--parser-options",
        "project:false",
        // The rules that do need it would stop ESLint before it reports anything
        // (ADR-0076); promise-rules.lint.test.ts covers them.
        "--rule",
        "@typescript-eslint/no-floating-promises: off",
        "--rule",
        "@typescript-eslint/no-misused-promises: off",
        "--format",
        "json",
      ],
      { cwd: ROOT, input: source, encoding: "utf-8" },
    );
  } catch (error) {
    // ESLint exits 1 when it reports errors; the JSON is still on stdout.
    output = (error as { stdout: string }).stdout;
  }
  const [result] = JSON.parse(output) as [
    { messages: (Report & { ruleId: string | null })[] },
  ];
  return result.messages.filter(
    (m) => m.ruleId !== null && ruleIds.includes(m.ruleId),
  );
};

/** The lines of `source` that `ruleId` (or any of them) reported, linted as if it were `filePath`. */
export const reportedLines = (
  filePath: string,
  source: string,
  ruleId: string | string[],
): Set<number> =>
  new Set(reports(filePath, source, ruleId).map(({ line }) => line));

// The two rules that judge an import: no-restricted-imports reads the specifier, and the local
// rule reads where a relative one lands (inner-layers-reach-infrastructure D-01).
export const IMPORT_RULES = [
  "no-restricted-imports",
  "boundaries/relative-imports-on-the-list",
];

/** Returns, for each case, the messages the import rules reported on its line. */
const lint = (filePath: string, cases: Case[]): string[][] => {
  const source = cases.map((c) => `import "${c.spec}";`).join("\n") + "\n";
  const reported = reports(filePath, source, IMPORT_RULES);
  return cases.map((_, i) =>
    reported.filter(({ line }) => line === i + 1).map((r) => r.message),
  );
};

export const expectCases = (filePath: string, cases: Case[]) => {
  const actual = lint(filePath, cases);
  const wrong = cases
    .map((c, i) => ({
      ...c,
      got: actual[i].length > 0,
      byRule:
        !c.rejected ||
        !c.rule ||
        actual[i].some((m) => m.includes(BOUNDARY_RULES[c.rule!])),
    }))
    .filter((c) => c.got !== c.rejected || !c.byRule)
    .map((c) =>
      c.got === c.rejected
        ? `${c.spec}: rejected, but not by ${c.rule}`
        : `${c.spec}: expected ${c.rejected ? "rejected" : "allowed"}, was ${c.got ? "rejected" : "allowed"}`,
    );
  expect(wrong).toEqual([]);
};
