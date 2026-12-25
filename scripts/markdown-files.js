import fs from "node:fs";
import path from "node:path";

const SKIPPED_DIRS = new Set(["node_modules", ".git", "dist", "coverage"]);

/**
 * Every `.md` file of a tree but those of its `docs/internal/`, the upstream's
 * working material. It walks the tree rather than asking git, because bootstrap
 * does not need a checkout.
 *
 * @param {string} root
 * @returns {string[]}
 */
export const markdownFiles = (root) => {
  const internalDir = path.join(root, "docs", "internal");
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return SKIPPED_DIRS.has(entry.name) || full === internalDir
          ? []
          : walk(full);
      }
      return entry.name.endsWith(".md") ? [full] : [];
    });
  return walk(root);
};
