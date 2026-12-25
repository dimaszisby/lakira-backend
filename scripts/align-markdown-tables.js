import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { markdownFiles } from "./markdown-files.js";

/**
 * Pads the columns of every Markdown table to one width, as Prettier writes them.
 * `scripts/bootstrap-fork.sh` renames words inside tables, and runs this last: a
 * new fork's `format:check` refused four files until it did (#436 J20).
 *
 * Plain JavaScript that needs no package, since bootstrap runs before
 * `npm install`. It counts characters, where Prettier counts the columns they
 * take on screen, so a table with wide ones (Chinese, most emoji) would come out
 * different: a test holds it to change nothing in this repository.
 *
 * Usage: node scripts/align-markdown-tables.js [root]
 */

// Prettier writes a delimiter of at least three dashes.
const MIN_WIDTH = 3;

const FENCE = /^\s*(```|~~~)/;
const ROW = /^\s*\|.*\|\s*$/;
const DELIMITER = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/;

/** A row's cells. An escaped pipe is part of one. */
const cellsOf = (row) =>
  row
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());

const widthOf = (text) => [...text].length;

const alignTable = (rows) => {
  const indent = rows[0].match(/^\s*/)[0];
  const [header, delimiter, ...body] = rows.map(cellsOf);
  const columns = delimiter.map((dashes, column) => ({
    left: dashes.startsWith(":"),
    right: dashes.endsWith(":"),
    width: Math.max(
      MIN_WIDTH,
      ...[header, ...body].map((cells) => widthOf(cells[column] ?? "")),
    ),
  }));

  const pad = (cell, { left, right, width }) => {
    const space = width - widthOf(cell);
    const before = right ? (left ? Math.floor(space / 2) : space) : 0;
    return " ".repeat(before) + cell + " ".repeat(space - before);
  };
  const write = (cells) => `${indent}| ${cells.join(" | ")} |`;

  return [header, delimiter, ...body].map((cells) =>
    write(
      columns.map((column, i) =>
        cells === delimiter
          ? (column.left ? ":" : "-") +
            "-".repeat(column.width - 2) +
            (column.right ? ":" : "-")
          : pad(cells[i] ?? "", column),
      ),
    ),
  );
};

const alignTables = (source) => {
  const lines = source.split("\n");
  const aligned = [];
  let inFence = false;
  for (let i = 0; i < lines.length; ) {
    if (FENCE.test(lines[i])) inFence = !inFence;
    const startsTable =
      !inFence && ROW.test(lines[i]) && DELIMITER.test(lines[i + 1] ?? "");
    let end = i + 1;
    if (startsTable) {
      while (ROW.test(lines[end] ?? "")) end += 1;
    }
    const block = lines.slice(i, end);
    aligned.push(...(startsTable ? alignTable(block) : block));
    i = end;
  }
  return aligned.join("\n");
};

const root = path.resolve(
  process.argv[2] ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), ".."),
);

let changed = 0;
for (const file of markdownFiles(root)) {
  const source = fs.readFileSync(file, "utf-8");
  const aligned = alignTables(source);
  if (aligned !== source) {
    fs.writeFileSync(file, aligned);
    changed += 1;
  }
}
console.log(`Aligned the Markdown tables of ${changed} files.`);
