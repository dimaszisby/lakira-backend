import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const TSCONFIG = fileURLToPath(new URL("../tsconfig.json", import.meta.url));

/**
 * The features' short aliases, as `tsconfig.json` maps them: the one list of them (ADR-0092,
 * #391 Q46). Jest's mapper and the build's rewriter are built from it, so a feature is added
 * in one place. `dir` is under `src/`, and under `dist/` once built.
 *
 * @returns {{ alias: string, dir: string }[]}
 */
export function featureAliases() {
  // tsconfig.json holds comments, so it is not plain JSON.
  const { config, error } = ts.readConfigFile(TSCONFIG, ts.sys.readFile);
  if (error) {
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  }
  /** @type {[string, string[]][]} */
  const paths = Object.entries(config.compilerOptions.paths);
  return paths
    .filter(([alias]) => /^@\/features\/[^/]+\/\*$/.test(alias))
    .map(([alias, [target]]) => ({
      alias: path.posix.dirname(alias),
      dir: path.posix.relative("src", path.posix.dirname(target)),
    }));
}
