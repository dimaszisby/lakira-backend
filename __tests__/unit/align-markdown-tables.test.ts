import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * #436 J20. bootstrap-fork.sh runs this after its renames, before `npm install`, so it
 * cannot call Prettier: it must write a table as Prettier does. Run by Node with no
 * loader, as bootstrap runs it.
 */
const ROOT = path.resolve(__dirname, "../..");
const SCRIPT = path.join(ROOT, "scripts/align-markdown-tables.js");

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

const tree = (files: Record<string, string>): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "align-tables-"));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
};
const align = (dir: string) =>
  execFileSync(process.execPath, [SCRIPT, dir], {
    stdio: "pipe",
    encoding: "utf-8",
  });
const PRETTIER = path.join(ROOT, "node_modules/prettier/bin/prettier.cjs");
const formatted = (source: string) =>
  execFileSync(process.execPath, [PRETTIER, "--parser", "markdown"], {
    input: source,
    encoding: "utf-8",
  });
const read = (dir: string, file: string) =>
  fs.readFileSync(path.join(dir, file), "utf-8");

describe("align-markdown-tables.js", () => {
  it.each([
    [
      "a column left too wide",
      "| a | bbbbbb |\n| - | --------- |\n| c | d |\n",
    ],
    ["a column left too narrow", "| a | b |\n| --- | --- |\n| cccccc | d |\n"],
    [
      "each alignment",
      "| left | right | centre | none |\n| :- | -: | :-: | - |\n| a | b | c | d |\n| aaaaaa | bbbbbbb | cccccccc | ddddd |\n",
    ],
    [
      "an escaped pipe and an empty cell",
      "| a | b |\n| --- | --- |\n| `x \\| yyyy` |  |\n",
    ],
    [
      "a table in a list, and one at the end of the file",
      "- item\n\n  | a | b |\n  | --- | --- |\n  | cccc | d |\n\n| a |\n| - |\n| bbbb |\n",
    ],
  ])("writes %s as Prettier does", (_name, source) => {
    const dir = tree({ "docs/a.md": source });

    expect(align(dir)).toContain("of 1 files");

    const aligned = read(dir, "docs/a.md");
    expect(aligned).toBe(formatted(source));
    expect(align(dir)).toContain("of 0 files");
  });

  it("leaves alone what is no table, and docs/internal", () => {
    const table = "| a | b |\n| --- | --- |\n| cccccc | d |\n";
    const files = {
      "docs/fenced.md": `\`\`\`md\n${table}\`\`\`\n`,
      "docs/no-delimiter.md": "| a | b |\n| cccccc | d |\n",
      "docs/internal/kit.md": table,
      "node_modules/x/README.md": table,
      "notes.txt": table,
    };
    const dir = tree(files);

    align(dir);

    for (const [file, content] of Object.entries(files)) {
      expect(read(dir, file)).toBe(content);
    }
  });

  // Prettier formats these files, so whatever this script would change, it gets wrong.
  // The template only: bootstrap runs it once, and a fork's own tables may hold wide
  // characters, which it does not measure.
  const isTemplate =
    JSON.parse(read(ROOT, "package.json")).name === "lakira-backend";
  const itTemplate = isTemplate ? it : it.skip;
  itTemplate("changes nothing in this repository", () => {
    const files = execFileSync("git", ["ls-files", "-z", "*.md"], {
      cwd: ROOT,
      encoding: "utf-8",
    })
      .split("\0")
      .filter((file) => file && fs.existsSync(path.join(ROOT, file)))
      .filter((file) => !file.startsWith("docs/internal/"));
    expect(files.length).toBeGreaterThan(50);
    const dir = tree(
      Object.fromEntries(files.map((file) => [file, read(ROOT, file)])),
    );

    align(dir);

    expect(
      files.filter((file) => read(dir, file) !== read(ROOT, file)),
    ).toEqual([]);
  });
});
