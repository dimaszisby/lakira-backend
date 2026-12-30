import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";

/**
 * #562 (ADR-0156). `scripts/remove-example-domain.mjs` takes the example out of a fork. The
 * second job of `fork-smoke.yml` runs it on a real one; this names the file at once when a
 * change breaks it. It leaves with the example.
 */
const ROOT = path.resolve(__dirname, "../..");
const SCRIPT = path.join(ROOT, "scripts/remove-example-domain.mjs");

// Jest loads no ES module, so each call is a child process.
const evaluate = (expression: string, cwd = ROOT) => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const s = await import(${JSON.stringify(SCRIPT)});
       process.stdout.write(JSON.stringify(${expression}));`,
    ],
    { cwd, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (status !== 0) throw new Error(stderr);
  return JSON.parse(stdout) as unknown;
};

describe("what the script removes", () => {
  let listed: string[];
  let files: string[];
  let stripped: Map<string, string>;

  beforeAll(() => {
    // Throws, naming the file and the line, on a pair of comments that does not close.
    const found = evaluate(
      "{ listed: s.EXAMPLE_PATHS, files: s.projectFiles(process.cwd()), stripped: [...s.strippedFiles(process.cwd())] }",
    ) as {
      listed: string[];
      files: string[];
      stripped: [string, string][];
    };
    ({ listed, files } = found);
    stripped = new Map(found.stripped);
  });

  it("is on disk, each listed once", () => {
    expect(
      listed.filter((file) => !fs.existsSync(path.join(ROOT, file))),
    ).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("is imported by no file that stays", () => {
    const isExample = (file: string) =>
      listed.some((entry) => file === entry || file.startsWith(`${entry}/`));
    const { compilerOptions } = ts.parseConfigFileTextToJson(
      "tsconfig.json",
      fs.readFileSync(path.join(ROOT, "tsconfig.json"), "utf-8"),
    ).config as { compilerOptions: { paths: Record<string, string[]> } };
    const aliases = Object.entries(compilerOptions.paths)
      .filter(([alias, [target]]) => alias.endsWith("/*") && target)
      .map(([alias, [target]]): [string, string] => [
        alias.slice(0, -1),
        path.posix.normalize(target!.slice(0, -1)),
      ])
      .sort(([a], [b]) => b.length - a.length);
    /** The file or folder an import names, from the root and with no extension. */
    const resolve = (specifier: string, from: string) => {
      const bare = specifier.replace(/\.(?:js|ts|mjs|cjs)$/, "");
      if (bare.startsWith(".")) {
        return path.posix.join(path.posix.dirname(from), bare);
      }
      const alias = aliases.find(([prefix]) => bare.startsWith(prefix));
      return alias && alias[1] + bare.slice(alias[0].length);
    };

    const importers = files
      .filter((file) => /\.(?:ts|js|mjs|cjs)$/.test(file) && !isExample(file))
      .flatMap((file) => {
        const source =
          stripped.get(file) ?? fs.readFileSync(path.join(ROOT, file), "utf-8");
        const specifiers = [
          ...ts.preProcessFile(source).importedFiles.map((i) => i.fileName),
          ...[...source.matchAll(/\bjest\.\w+\(\s*"([^"]+)"/g)].map(
            ([, specifier]) => specifier!,
          ),
        ];
        return specifiers
          .map((specifier) => ({
            specifier,
            target: resolve(specifier, file),
          }))
          .filter(
            ({ target }) =>
              target &&
              [target, `${target}.ts`, `${target}.js`].some(isExample),
          )
          .map(({ specifier }) => `${file} -> ${specifier}`);
      });

    if (importers.length > 0) {
      throw new Error(
        "A file that a fork keeps imports the example. Put the import between\n" +
          "`// example-domain:start` and `// example-domain:end`, use something of the base,\n" +
          "or list the file in EXAMPLE_PATHS (ADR-0156).\n" +
          `Found:\n  ${importers.join("\n  ")}`,
      );
    }
  });
});

describe("the lines between the two comments", () => {
  const strip = (...lines: string[]) =>
    evaluate(`s.stripExample(${JSON.stringify(lines.join("\n"))}, "a.ts")`);

  it("go, the comments with them, in both comment styles", () => {
    expect(
      strip(
        "a",
        "  // example-domain:start",
        "b",
        "  // example-domain:end",
        "c",
        "# example-domain:start",
        "d",
        "# example-domain:end",
      ),
    ).toBe("a\nc");
  });

  it.each([
    [
      "a start with no end",
      ["x", "// example-domain:start", "y"],
      "a.ts:2: a start with no end",
    ],
    ["an end with no start", ["// example-domain:end"], "an end with no start"],
    [
      "a start inside another",
      ["// example-domain:start", "// example-domain:start"],
      "a.ts:2: a second start",
    ],
    [
      "a comment that is nearly one",
      ["// example-domain:start (the queue)", "// example-domain:end"],
      "a.ts:1: not a marker this script reads",
    ],
  ])("stop it on %s", (_name, lines, message) => {
    expect(() => strip(...lines)).toThrow(message);
  });
});

describe("the migration that drops the example's tables", () => {
  const nameAfter = (existing: string[]) =>
    evaluate(
      `s.dropMigrationName(${JSON.stringify(existing)}, new Date("2027-01-02T03:04:05Z"))`,
    );

  it("runs last, whatever the clock says", () => {
    expect(nameAfter(["20260101000000-a.cjs"])).toBe(
      "20270102030405-drop-example-domain.cjs",
    );
    expect(nameAfter(["20280101000000-a.cjs", "20260101000000-b.cjs"])).toBe(
      "20280101000001-drop-example-domain.cjs",
    );
  });

  it("is not added again to a fork that copied it by hand", () => {
    expect(
      nameAfter([
        "20260101000000-a.cjs",
        "20260201000000-drop-example-domain.cjs",
      ]),
    ).toBeNull();
  });
});

describe("a project it must not touch", () => {
  const SHARED = "// example-domain:start\nexample();\n// example-domain:end\n";
  let dir: string;

  const git = (...args: string[]) => {
    const { status, stderr } = spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { cwd: dir, encoding: "utf-8" },
    );
    if (status !== 0) throw new Error(stderr);
  };
  const run = () => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["scripts/remove-example-domain.mjs"],
      { cwd: dir, encoding: "utf-8" },
    );
    return { status, output: stdout + stderr };
  };
  const project = (name: string, shared: string) => {
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name }));
    fs.writeFileSync(path.join(dir, "app.ts"), shared);
    fs.mkdirSync(path.join(dir, "scripts"));
    fs.copyFileSync(
      SCRIPT,
      path.join(dir, "scripts/remove-example-domain.mjs"),
    );
  };
  const commit = () => {
    git("init", "--quiet");
    git("add", "package.json", "app.ts", "scripts");
    git("commit", "--quiet", "--no-verify", "-m", "x");
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "remove-example-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const expectRefused = (reason: string) => {
    const { status, output } = run();
    expect(output).toContain(reason);
    expect(output).toContain("Nothing was changed.");
    expect(status).toBe(1);
    expect(fs.readFileSync(path.join(dir, "app.ts"), "utf-8")).toContain(
      "example();",
    );
  };

  it("is refused while it still has the template's name", () => {
    project("lakira-backend", SHARED);
    commit();
    expectRefused("a fork not renamed yet");
  });

  it("is refused with no git to undo it", () => {
    project("my-app", SHARED);
    expectRefused("not a git repository");
  });

  it("is refused with an uncommitted change", () => {
    project("my-app", SHARED);
    commit();
    fs.writeFileSync(path.join(dir, "app.ts"), `${SHARED}mine();\n`);
    expectRefused("There are uncommitted changes");
  });

  it("is refused before npm ci", () => {
    project("my-app", SHARED);
    commit();
    expectRefused("run npm ci first");
  });

  it("is left alone once the example is gone", () => {
    project("my-app", "mine();\n");
    commit();
    const { status, output } = run();
    expect(output).toContain("nothing left to remove");
    expect(status).toBe(0);
  });
});
