import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * #391 Q46 (ADR-0092): the features' short aliases were listed by hand in tsconfig.json,
 * Jest's mapper and the build's rewriter, so a feature added to one and not the others
 * typechecked and failed later. tsconfig.json is the one list; the other two read it.
 * Each module runs in a child process, since Jest loads no ES module.
 */
const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "src");

/** Every `src/features/<audience>/<name>`, as `{ alias, dir }`. */
const onDisk = fs
  .readdirSync(path.join(SRC, "features"), { withFileTypes: true })
  .filter((audience) => audience.isDirectory())
  .flatMap((audience) =>
    fs
      .readdirSync(path.join(SRC, "features", audience.name), {
        withFileTypes: true,
      })
      .filter((feature) => feature.isDirectory())
      .map((feature) => ({
        alias: `@/features/${feature.name}`,
        dir: `features/${audience.name}/${feature.name}`,
      })),
  )
  .sort((a, b) => a.alias.localeCompare(b.alias));

const evaluate = <T>(script: string): T => {
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    { cwd: ROOT, encoding: "utf-8", env: {} },
  );
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout) as T;
};

describe("the features' short aliases", () => {
  it("names every feature in src/features, and no other", () => {
    const listed = evaluate<typeof onDisk>(
      'const { featureAliases } = await import("./scripts/feature-aliases.mjs"); process.stdout.write(JSON.stringify(featureAliases()));',
    );

    expect(onDisk.length).toBeGreaterThan(0);
    expect(listed.sort((a, b) => a.alias.localeCompare(b.alias))).toEqual(
      onDisk,
    );
  });

  it("is mapped by Jest in every project", () => {
    const { projects } = evaluate<{
      projects: { moduleNameMapper: Record<string, string> }[];
    }>(
      'const { default: c } = await import("./jest.config.mjs"); process.stdout.write(JSON.stringify(c));',
    );
    // As Jest resolves one: the first pattern that matches.
    const resolve = (mapper: Record<string, string>, specifier: string) => {
      const [pattern, target] = Object.entries(mapper).find(([key]) =>
        new RegExp(key).test(specifier),
      )!;
      return specifier.replace(new RegExp(pattern), target);
    };

    expect(projects).toHaveLength(3);
    for (const { moduleNameMapper } of projects) {
      for (const { alias, dir } of onDisk) {
        expect(resolve(moduleNameMapper, `${alias}/a/b.js`)).toBe(
          `<rootDir>/src/${dir}/a/b.ts`,
        );
        expect(resolve(moduleNameMapper, `${alias}/a/b`)).toBe(
          `<rootDir>/src/${dir}/a/b`,
        );
        expect(resolve(moduleNameMapper, alias)).toBe(
          `<rootDir>/src/${dir}/index.ts`,
        );
      }
    }
  });

  it("is rewritten by the build", () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "feature-aliases-"));
    try {
      const write = (rel: string, content: string) => {
        const file = path.join(cwd, "dist", rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      };
      for (const { dir } of onDisk) {
        write(`${dir}/index.js`, "");
        write(`${dir}/a/b.js`, "");
      }
      write("utils/c.js", "");
      write(
        "shared/main.js",
        [
          ...onDisk.flatMap(({ alias }) => [
            `import { x } from "${alias}/a/b.js";`,
            `import { y } from "${alias}";`,
          ]),
          'import { z } from "@/utils/c.js";',
        ].join("\n"),
      );

      const result = spawnSync(
        process.execPath,
        [path.join(ROOT, "scripts/resolve-build-aliases.mjs")],
        { cwd, encoding: "utf-8", env: {} },
      );

      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(
        fs.readFileSync(path.join(cwd, "dist/shared/main.js"), "utf-8"),
      ).toBe(
        [
          ...onDisk.flatMap(({ dir }) => [
            `import { x } from "../${dir}/a/b.js";`,
            `import { y } from "../${dir}/index.js";`,
          ]),
          'import { z } from "../utils/c.js";',
        ].join("\n"),
      );
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("is written out in tsconfig.json alone", () => {
    for (const file of [
      "jest.config.mjs",
      "scripts/resolve-build-aliases.mjs",
      "scripts/feature-aliases.mjs",
    ]) {
      const content = fs.readFileSync(path.join(ROOT, file), "utf-8");
      expect(
        onDisk.filter(({ alias }) => content.includes(`${alias}/`)),
      ).toEqual([]);
    }
  });
});
