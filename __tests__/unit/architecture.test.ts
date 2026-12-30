import fs from "fs";
import os from "os";
import path from "path";
import ts from "typescript";

const SRC_FEATURES = path.resolve(__dirname, "../../src/features");

// The audience directories under src/features, read as eslint.config.mjs reads them
// (#320 Y41). Written out as ["public", "shared"], a third one was invisible here.
const AUDIENCES = fs
  .readdirSync(SRC_FEATURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const AUDIENCE = `(?:${AUDIENCES.join("|")})`;

function getFeatureDirs(): string[] {
  const dirs: string[] = [];

  for (const scope of AUDIENCES) {
    const scopeDir = path.join(SRC_FEATURES, scope);
    if (!fs.existsSync(scopeDir)) continue;
    const entries = fs.readdirSync(scopeDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        dirs.push(path.join(scopeDir, entry.name));
      }
    }
  }
  return dirs;
}

// Every extension eslint.config.mjs lints under src (its EXT), not `.ts` alone (X44).
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

function getAllSourceFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...getAllSourceFiles(fullPath));
    } else if (SOURCE_FILE.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      results.push(fullPath);
    }
  }
  return results;
}

// The feature a path belongs to (`src/features/<audience>/<feature>`), or null outside features.
function owningFeature(file: string): string | null {
  const rel = path.relative(SRC_FEATURES, file).split(path.sep);
  if (rel[0] === ".." || rel.length < 3) return null;
  return path.join(SRC_FEATURES, rel[0], rel[1]);
}

const RELATIVE_SPECIFIER =
  /(?:from\s+|import\s*\(\s*|import\s+)"(\.{1,2}\/[^"]+)"/g;

// Every feature a file imports, with the path inside it (`/public.js`): aliased, in either
// spelling, or relative. The pair checks read only the alias, so a relative import into
// another feature's public.ts made no edge (#320 Y47).
const ALIASED_FEATURE_IMPORT = new RegExp(
  String.raw`from\s+["']@\/features\/(?:${AUDIENCE}\/)?([^/"']+)([^"']*)["']`,
  "g",
);
const RELATIVE_FROM = /from\s+["'](\.{1,2}\/[^"']+)["']/g;

function importedFeatures(
  file: string,
  content: string,
): { target: string; rest: string }[] {
  const found: { target: string; rest: string }[] = [];
  for (const [, target, rest] of content.matchAll(ALIASED_FEATURE_IMPORT)) {
    found.push({ target, rest });
  }
  for (const [, specifier] of content.matchAll(RELATIVE_FROM)) {
    const resolved = path.resolve(path.dirname(file), specifier);
    const feature = owningFeature(resolved);
    if (!feature) continue;
    found.push({
      target: path.basename(feature),
      rest: `/${path.relative(feature, resolved).split(path.sep).join("/")}`,
    });
  }
  return found;
}

// ADR-0044 / feature-boundary-audience-paths D-04: a relative import that lands in another
// feature must go through its public.ts, or its contract.ts (ADR-0078). ESLint's own rules
// cannot see this without knowing which feature the importing file is in; the local rule in
// eslint.config.mjs does so for the inner layers only.
function crossFeatureRelativeImports(file: string, content: string): string[] {
  const owner = owningFeature(file);
  if (!owner) return [];
  const offenders: string[] = [];
  for (const [, specifier] of content.matchAll(RELATIVE_SPECIFIER)) {
    const target = path.resolve(path.dirname(file), specifier);
    const targetFeature = owningFeature(target);
    if (!targetFeature || targetFeature === owner) continue;
    const intoPublic = /^(?:public|contract)(?:\.[jt]s)?$/.test(
      path.relative(targetFeature, target),
    );
    if (!intoPublic) offenders.push(specifier);
  }
  return offenders;
}

const parseSource = (file: string, code: string): ts.SourceFile =>
  ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);

function nodesOf(root: ts.Node): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

// The methods of a Zod schema that take an error text, as a string or as `{ message }`.
const ZOD_CHECKS = new Set(
  (
    "min max length nonempty regex email url guid uuid datetime date time int positive " +
    "nonnegative negative finite multipleOf refine strict addIssue string number boolean " +
    "enum union literal startsWith endsWith includes"
  ).split(" "),
);

/** Every error text a schema writes out itself, rather than taking it from ZodMessages. */
function inlineZodMessages(source: ts.SourceFile): string[] {
  const nodes = nodesOf(source);
  const isText = (node: ts.Node) =>
    ts.isStringLiteralLike(node) || ts.isTemplateExpression(node);
  const localTexts = new Set(
    nodes
      .filter(ts.isVariableDeclaration)
      .filter((node) => node.initializer && isText(node.initializer))
      .map((node) => node.name.getText(source)),
  );
  const isInline = (node: ts.Node) =>
    isText(node) || (ts.isIdentifier(node) && localTexts.has(node.text));

  return nodes.filter(ts.isCallExpression).flatMap((call) => {
    const { expression } = call;
    // `zUTCDateTime("...")`: a rule of ours that is told its text.
    if (ts.isIdentifier(expression) && /^z[A-Z]/.test(expression.text)) {
      return call.arguments.filter(isInline).map((arg) => arg.getText(source));
    }
    if (
      !ts.isPropertyAccessExpression(expression) ||
      !ZOD_CHECKS.has(expression.name.text)
    ) {
      return [];
    }
    return call.arguments.flatMap((arg, index) => {
      if (ts.isObjectLiteralExpression(arg)) {
        return arg.properties
          .filter(ts.isPropertyAssignment)
          .filter(
            (property) =>
              /^(?:message|error)$/.test(property.name.getText(source)) &&
              isInline(property.initializer),
          )
          .map((property) => property.initializer.getText(source));
      }
      // The first argument is the check's own value: `.startsWith("Bearer ")`.
      return index > 0 && isInline(arg) ? [arg.getText(source)] : [];
    });
  });
}

describe("Architecture enforcement", () => {
  const featureDirs = getFeatureDirs();

  describe("required subdirectories per feature", () => {
    const REQUIRED_SUBDIRS = ["application", "infrastructure"];
    // analytics has a domain/ dir with types/buckets — it qualifies
    const DOMAIN_REQUIRED = ["domain"];

    for (const featureDir of featureDirs) {
      const featureName = path.basename(featureDir);

      it(`${featureName} has application/ and infrastructure/`, () => {
        for (const sub of REQUIRED_SUBDIRS) {
          const subPath = path.join(featureDir, sub);
          expect(fs.existsSync(subPath)).toBe(true);
        }
      });

      it(`${featureName} has domain/`, () => {
        for (const sub of DOMAIN_REQUIRED) {
          const subPath = path.join(featureDir, sub);
          expect(fs.existsSync(subPath)).toBe(true);
        }
      });
    }
  });

  describe("no sequelize imports in application layer", () => {
    for (const featureDir of featureDirs) {
      const featureName = path.basename(featureDir);
      const appDir = path.join(featureDir, "application");
      const appFiles = getAllSourceFiles(appDir);

      for (const file of appFiles) {
        const relPath = path.relative(SRC_FEATURES, file);
        it(`${featureName}: ${path.basename(file)} does not import sequelize`, () => {
          const content = fs.readFileSync(file, "utf-8");
          const hasSequelizeImport = /from\s+['"]sequelize['"]/.test(content);
          expect(hasSequelizeImport).toBe(false);
        });
      }
    }
  });

  describe("all buildXFeature() accept overrides parameter", () => {
    for (const featureDir of featureDirs) {
      const featureName = path.basename(featureDir);
      const featureFile = path.join(featureDir, "feature.ts");

      if (!fs.existsSync(featureFile)) continue;

      it(`${featureName}/feature.ts buildXFeature accepts overrides`, () => {
        const content = fs.readFileSync(featureFile, "utf-8");
        const fnMatch = content.match(
          /export\s+const\s+build\w+Feature\s*=\s*\(([^)]*)\)/,
        );
        expect(fnMatch).not.toBeNull();
        const params = fnMatch![1].trim();
        // Must have at least one parameter (the overrides bag)
        expect(params.length).toBeGreaterThan(0);
        // The parameter should have a default value of {} (optional)
        expect(params).toContain("=");
      });
    }
  });

  // ADR-0123 (#433, #434): a cache call to Redis goes through
  // `shared/cache/redis-cache.ts`, which gives each command the deadline and
  // never throws. A cached read with no deadline stalled on a Redis that hung,
  // and a cache write that threw turned a committed write into a 500.
  describe("cache calls reach Redis through one module", () => {
    const SRC_ROOT = path.resolve(__dirname, "../../src");
    // Each of these bounds its own Redis calls: the cache module, the limiters'
    // store and the attempt counters (ADR-0121), and the readiness probe, which
    // has its own timeout.
    const ALLOWED = [
      "utils/redis-client.ts",
      "shared/cache/redis-cache.ts",
      "shared/middleware/rate-limiter.ts",
      "features/shared/auth/feature.ts",
      "app.ts",
    ];
    const IMPORTS_CLIENT =
      /import\s*\{[^}]*\bredisClient\b[^}]*\}\s*from\s*"[^"]*redis-client\.js"/;

    it("only the listed files import redisClient", () => {
      const importers = getAllSourceFiles(SRC_ROOT)
        .filter((file) => IMPORTS_CLIENT.test(fs.readFileSync(file, "utf-8")))
        .map((file) => path.relative(SRC_ROOT, file).split(path.sep).join("/"));
      expect(importers.filter((file) => !ALLOWED.includes(file))).toEqual([]);
      // The list holds no file that no longer needs it.
      expect(
        ALLOWED.filter(
          (file) =>
            file !== "utils/redis-client.ts" && !importers.includes(file),
        ),
      ).toEqual([]);
    });
  });

  // #375: the architecture P3s of the dated run of 2026-11-29.
  describe("conventions the 2026-11-29 run found drifting (#375)", () => {
    const SRC_ROOT = path.resolve(__dirname, "../../src");
    const rel = (file: string) =>
      path.relative(SRC_ROOT, file).split(path.sep).join("/");
    const files = () => getAllSourceFiles(SRC_ROOT);

    // Naming: the rule names the adapter XRepositorySequelize; eight used Repo.
    it("names every Sequelize repository *RepositorySequelize", () => {
      const offenders = files().filter(
        (file) =>
          /RepoSequelize/.test(path.basename(file)) ||
          /\bclass\s+\w*RepoSequelize\b/.test(fs.readFileSync(file, "utf-8")),
      );
      expect(offenders.map(rel)).toEqual([]);
    });

    // Z45: one factory name for a persisted entity, and a private touch().
    it("builds an entity from a row with fromPersistence, and keeps touch() private", () => {
      const entities = files().filter((file) =>
        /\/domain\/entities\//.test(rel(file)),
      );
      expect(entities.length).toBeGreaterThan(5);
      const offenders = entities.flatMap((file) => {
        const content = fs.readFileSync(file, "utf-8");
        return [
          ...(/\bstatic\s+fromProps\b/.test(content)
            ? [`${rel(file)}: fromProps`]
            : []),
          ...(/^\s+(?:public\s+)?touch\s*\(/m.test(content)
            ? [`${rel(file)}: public touch()`]
            : []),
        ];
      });
      expect(offenders).toEqual([]);
    });

    // Z43: a token is minted and hashed through TokenHasher, never inline.
    it("mints and hashes no token in an application layer", () => {
      const offenders = files().filter(
        (file) =>
          /\/application\//.test(rel(file)) &&
          /\b(?:createHash|randomBytes)\s*\(/.test(
            fs.readFileSync(file, "utf-8"),
          ),
      );
      expect(offenders.map(rel)).toEqual([]);
    });

    // Z44: the ownership rule lives in its feature.
    it("keeps no feature's rule in src/utils/db-helper.ts", () => {
      expect(fs.existsSync(path.join(SRC_ROOT, "utils/db-helper.ts"))).toBe(
        false,
      );
    });
  });

  // #446: the architecture P3s of the dated run of 2026-12-22.
  describe("conventions the 2026-12-22 run found drifting (#446)", () => {
    const SRC_ROOT = path.resolve(__dirname, "../../src");
    const rel = (file: string) =>
      path.relative(SRC_ROOT, file).split(path.sep).join("/");
    const parsed = getAllSourceFiles(SRC_ROOT).map((file) => ({
      file: rel(file),
      source: parseSource(file, fs.readFileSync(file, "utf-8")),
    }));

    // H40: the six files that cannot go through loadEnvOrExit(), each with its reason in
    // `.claude/rules/environment.md`.
    const READS_PROCESS_ENV = [
      "config/app-name.ts",
      "config/config.cjs",
      "config/envManager.ts",
      "config/loadEnv.ts",
      "config/zodEnv.ts",
      "utils/logger.ts",
    ];

    it("reads process.env in the listed files only", () => {
      const readers = parsed.filter(({ source }) =>
        nodesOf(source).some(
          (node) =>
            (ts.isPropertyAccessExpression(node) &&
              node.getText(source) === "process.env") ||
            // `import { env } from "node:process"` reads it under another name.
            (ts.isImportDeclaration(node) &&
              /^["'](?:node:)?process["']$/.test(
                node.moduleSpecifier.getText(source),
              )),
        ),
      );

      expect(readers.map(({ file }) => file).sort()).toEqual(READS_PROCESS_ENV);
    });

    // H41: a text the client reads is in ZodMessages. A startup error in src/config names the
    // variable to fix and reaches no client.
    it("finds an error text written in a schema, however it is given", () => {
      const inline = (code: string) =>
        inlineZodMessages(parseSource("schema.ts", code)).length;

      expect(inline('z.string().min(1, "Required")')).toBe(1);
      expect(inline('z.string().min(1, { message: "Required" })')).toBe(1);
      expect(inline("ctx.addIssue({ message: `Over ${max}` })")).toBe(1);
      expect(inline('const M = "No"; ctx.addIssue({ message: M })')).toBe(1);
      expect(inline('zUTCDateTime("Invalid start")')).toBe(1);

      expect(inline("z.string().min(1, ZodMessages.common.x)")).toBe(0);
      expect(inline("ctx.addIssue({ message: ZodMessages.a.b(max) })")).toBe(0);
      expect(inline('text.replace("a", "b")')).toBe(0);
      expect(inline('z.string().openapi({ description: "Text" })')).toBe(0);
    });

    it("writes no error text in a schema outside src/config", () => {
      const schemas = parsed.filter(
        ({ file, source }) =>
          !file.startsWith("config/") && /from "zod"/.test(source.text),
      );
      expect(schemas.length).toBeGreaterThan(5);

      const offenders = schemas.flatMap(({ file, source }) =>
        inlineZodMessages(source).map((text) => `${file}: ${text}`),
      );
      expect(offenders).toEqual([]);
    });

    // #509, ADR-0146: `zGuid` reads an id in lower case, as Postgres returns it. The spec's
    // schemas, which only describe, are apart.
    it("checks a request's id through zGuid only", () => {
      const checks = parsed.flatMap(({ file, source }) =>
        file.startsWith("lib/openapi/") || !/from "zod"/.test(source.text)
          ? []
          : nodesOf(source)
              .filter(
                (node) =>
                  ts.isCallExpression(node) &&
                  ts.isPropertyAccessExpression(node.expression) &&
                  /^(?:guid|uuid(?:v\d)?)$/.test(node.expression.name.text),
              )
              .map(() => file),
      );
      expect(checks).toEqual(["constants/zod/zod-rules.ts"]);
    });

    // H42: one place turns a stored row into the domain.
    it("rebuilds an entity from stored data in a mapper only", () => {
      const isMapper = (file: string) =>
        /\/infrastructure\/(?:persistence\/)?mappers\//.test(file);
      const ALSO_ALLOWED: string[] = [
        // example-domain:start
        // From the JSON it stored.
        "features/public/metric-category/infrastructure/cache/CachedMetricCategoryRepository.ts",
        // example-domain:end
      ];

      const offenders = parsed.flatMap(({ file, source }) =>
        isMapper(file) || ALSO_ALLOWED.includes(file)
          ? []
          : nodesOf(source)
              .filter(
                (node) =>
                  (ts.isCallExpression(node) &&
                    ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === "fromPersistence") ||
                  // A repository that builds the plain domain shape calls no factory.
                  (/RepositorySequelize\.ts$/.test(file) &&
                    (ts.isVariableDeclaration(node) ||
                      ts.isFunctionDeclaration(node)) &&
                    /^to(?:Domain|Entity)/.test(
                      node.name?.getText(source) ?? "",
                    )),
              )
              .map((node) => `${file}: ${node.getText(source).split("\n")[0]}`),
      );
      expect(offenders).toEqual([]);
    });

    // H43: `execute(userId, organizationId, id)` takes three strings, and two swapped still
    // compile. A lone value may be passed as it is.
    it("gives every use case and query one argument", () => {
      const executes = parsed
        .filter(({ file }) => /\/application\//.test(file))
        .flatMap(({ file, source }) =>
          nodesOf(source)
            .filter(ts.isMethodDeclaration)
            .filter((method) => method.name.getText(source) === "execute")
            .map((method) => ({ file, count: method.parameters.length })),
        );

      expect(executes.length).toBeGreaterThan(30);
      expect(executes.filter(({ count }) => count > 1)).toEqual([]);
    });

    // H44. By name, so a method that shares its name with a used one passes. A getter only
    // reads a field, and may go unused.
    it("calls every entity and repository method the domain declares", () => {
      const declared = parsed
        .filter(({ file }) =>
          /\/domain\/(?:entities|repositories)\//.test(file),
        )
        .flatMap(({ file, source }) =>
          nodesOf(source)
            .filter(
              (node) =>
                ts.isMethodDeclaration(node) || ts.isMethodSignature(node),
            )
            .map((node) => ({ file, name: node.name.getText(source) })),
        );
      const used = new Set(
        parsed.flatMap(({ source }) =>
          nodesOf(source)
            .filter(ts.isPropertyAccessExpression)
            .map((node) => node.name.text),
        ),
      );

      expect(declared.length).toBeGreaterThan(50);
      expect(
        declared
          .filter(({ name }) => !used.has(name))
          .map(({ file, name }) => `${path.basename(file)}: ${name}`),
      ).toEqual([]);
    });
  });

  // ADR-0035: cache keys are a tenant boundary and must be scoped by organization,
  // independently of the repository layer's WHERE clauses. A soft convention already
  // failed here once — the viz/vizdash keys were user-only through three audits — so
  // this rule gives it teeth at CI time.
  describe("cache keys are tenant-scoped", () => {
    const SRC_ROOT = path.resolve(__dirname, "../../src");
    const USER_REF = /\b(?:userId|user\?\.id|user\.id)\b/;
    const ORG_REF = /organizationId|\borg\b/;

    // Keyed by user on purpose: a limit follows the person into each organization.
    const KEYED_BY_USER = [
      "features/shared/auth/infrastructure/providers/credentialAttempts.ts",
      "shared/middleware/rate-limiter.ts",
    ];

    // Every template literal in a file, with what it interpolates. Parsed, so a comment or
    // a nested template is read for what it is.
    const templatesIn = (content: string) => {
      const source = ts.createSourceFile(
        "file.ts",
        content,
        ts.ScriptTarget.Latest,
        true,
      );
      const found: { text: string; values: string[] }[] = [];
      const visit = (node: ts.Node): void => {
        if (ts.isTemplateExpression(node)) {
          found.push({
            text: node.getText(source),
            values: node.templateSpans.map((span) =>
              span.expression.getText(source),
            ),
          });
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return found;
    };

    const userOnlyKeys = (content: string) =>
      templatesIn(content)
        .filter(
          ({ text, values }) =>
            text.includes(":") &&
            values.some((value) => USER_REF.test(value)) &&
            !ORG_REF.test(text),
        )
        .map(({ text }) => text);

    // A key read after assertAuthenticated needs no `?.`; one that has it was built
    // without the assertion, and names `undefined` for a missing tenant (#374 Z25).
    const optionalUserKeys = (content: string) =>
      templatesIn(content)
        .filter(({ values }) =>
          values.some((value) => /\buser\?\./.test(value)),
        )
        .map(({ text }) => text);

    // Every file under src, not those that look like cache code. Picked by a word list, the
    // guard missed the metric-settings invalidator (architecture-boundaries D-04), the
    // metric-category writes (#320 Y43) and two features' cache.constants.ts (#391 Q43).
    const offendersOf = (keysIn: (content: string) => string[]) =>
      getAllSourceFiles(SRC_ROOT).flatMap((file) => {
        const rel = path.relative(SRC_ROOT, file).split(path.sep).join("/");
        return keysIn(fs.readFileSync(file, "utf-8")).map((text) => ({
          rel,
          text,
        }));
      });

    it("flags a key that names the user and no organization", () => {
      const content = [
        "// `commented:${userId}`",
        "const a = `metric:${userId}:${metricId}`;",
        "const b = `metric:${organizationId}:${userId}`;",
        "const c = `cursor:x:${req.user.id}:org:${org}:*`;",
        "const d = `list:${flag ? `mine:${user.id}` : 'all'}`;",
        "const e = `metric:${metricId}`;",
      ].join("\n");

      expect(userOnlyKeys(content)).toEqual([
        "`metric:${userId}:${metricId}`",
        "`list:${flag ? `mine:${user.id}` : 'all'}`",
        "`mine:${user.id}`",
      ]);
    });

    it("scopes every user-keyed template in src by organization", () => {
      const offenders = offendersOf(userOnlyKeys);

      expect(
        offenders.filter(({ rel }) => !KEYED_BY_USER.includes(rel)),
      ).toEqual([]);
      // An exception that no longer needs to be one goes.
      expect([...new Set(offenders.map(({ rel }) => rel))].sort()).toEqual(
        KEYED_BY_USER,
      );
    });

    it("reads the user of no template in src through ?.", () => {
      expect(optionalUserKeys("const k = `metric:${req.user?.id}`;")).toEqual([
        "`metric:${req.user?.id}`",
      ]);
      expect(offendersOf(optionalUserKeys)).toEqual([]);
    });
  });

  // #391 Q41: the metric-settings model carried a beforeUpdate hook that never ran, since
  // its repository updates rows in bulk, and that contradicted the entity. A rule belongs
  // to the entity, which every write goes through. The user model's password hooks are the
  // one exception (J48, #437).
  it("declares model lifecycle hooks on the user model only", () => {
    const SRC_ROOT = path.resolve(__dirname, "../../src");
    const HOOK = /\bhooks\s*:|\.addHook\(|\.(?:before|after)[A-Z]\w+\(/;

    for (const spelling of [
      "hooks: { beforeUpdate: f }",
      'Metric.addHook("beforeSave", f)',
      "Metric.beforeUpdate(f)",
    ]) {
      expect(spelling).toMatch(HOOK);
    }
    expect(
      getAllSourceFiles(SRC_ROOT)
        .filter((file) => HOOK.test(fs.readFileSync(file, "utf-8")))
        .map((file) => path.relative(SRC_ROOT, file).split(path.sep).join("/")),
    ).toEqual([
      "features/shared/auth/infrastructure/persistence/models/user.sequelize.ts",
    ]);
  });

  describe("relative imports stay inside their feature, or use its public.ts", () => {
    const from = path.join(
      SRC_FEATURES,
      "public/metric-log/application/use-cases/Example.ts",
    );

    it("flags a relative import into another feature's internals", () => {
      const content = [
        'import { A } from "../../../metric/application/ports/MetricAccessPort.js";',
        'import { B } from "../../../metric/public.js";',
        'import { C } from "../ports/MetricAccessPort.js";',
        'import { D } from "../../../../shared/auth/domain/entities/AuthUser.js";',
      ].join("\n");
      expect(crossFeatureRelativeImports(from, content)).toEqual([
        "../../../metric/application/ports/MetricAccessPort.js",
        "../../../../shared/auth/domain/entities/AuthUser.js",
      ]);
    });

    it("finds none in src/features", () => {
      const offenders: string[] = [];
      for (const featureDir of featureDirs) {
        for (const file of getAllSourceFiles(featureDir)) {
          for (const specifier of crossFeatureRelativeImports(
            file,
            fs.readFileSync(file, "utf-8"),
          )) {
            offenders.push(
              `${path.relative(SRC_FEATURES, file)} -> ${specifier}`,
            );
          }
        }
      }
      expect(offenders).toEqual([]);
    });
  });

  // ADR-0044 / decisions.md D-02, D-03: Sequelize models import each other across
  // features to declare foreign-key associations. Cross-module FKs are the deepest form
  // of coupling, and the real fix — ID-only references — is a separate initiative.
  // (The import-cycle reason once given here no longer applies: ADR-0045.) Frozen by
  // name so the boundary only ever moves deliberately. ESLint exempts these files; this is
  // the ratchet.
  describe("cross-feature model associations are frozen", () => {
    const FROZEN_MODEL_ASSOCIATION_IMPORTS: string[] = [
      // example-domain:start
      "public/analytics/infrastructure/persistence/TrendRepositorySequelize.ts -> metric-log",
      "public/metric/infrastructure/persistence/mappers/MetricReadMapper.ts -> metric-category",
      "public/metric/infrastructure/persistence/mappers/MetricReadMapper.ts -> metric-log",
      "public/metric/infrastructure/persistence/mappers/MetricReadMapper.ts -> metric-settings",
      "public/metric/infrastructure/persistence/models/metric.sequelize.ts -> metric-category",
      "public/metric/infrastructure/persistence/models/metric.sequelize.ts -> metric-log",
      "public/metric/infrastructure/persistence/models/metric.sequelize.ts -> metric-settings",
      // example-domain:end
    ];
    // Both spellings: the short alias (@/features/metric/...) and the full path
    // (@/features/public/metric/...). Matching only the first missed some.
    // Any feature name and either quote, as the lint's FEATURE reads them (X52).
    const MODEL_IMPORT = new RegExp(
      String.raw`from\s+["']@\/features\/(?:${AUDIENCE}\/)?[^/"']+\/infrastructure\/persistence\/models\/`,
      "g",
    );
    const MODEL_IMPORT_TARGET = new RegExp(
      String.raw`@\/features\/(?:${AUDIENCE}\/)?([^/"']+)\/`,
    );

    it("finds a model import in either spelling", () => {
      const sample = [
        'import { M } from "@/features/metric/infrastructure/persistence/models/metric.sequelize.js";',
        'import { M } from "@/features/public/metric/infrastructure/persistence/models/metric.sequelize.js";',
        // The lint takes any feature name and either quote (X52).
        "import { M } from '@/features/metric/infrastructure/persistence/models/metric.sequelize.js';",
        'import { M } from "@/features/metric2/infrastructure/persistence/models/m.sequelize.js";',
      ].join("\n");
      const targets = (sample.match(MODEL_IMPORT) ?? []).map(
        (m) => m.match(MODEL_IMPORT_TARGET)![1],
      );
      expect(targets).toEqual(["metric", "metric", "metric", "metric2"]);
    });

    it(`holds at the ${FROZEN_MODEL_ASSOCIATION_IMPORTS.length} recorded cross-feature model imports`, () => {
      const found: string[] = [];
      for (const featureDir of featureDirs) {
        for (const file of getAllSourceFiles(featureDir)) {
          const owner = path.basename(featureDir);
          const content = fs.readFileSync(file, "utf-8");
          for (const match of content.match(MODEL_IMPORT) ?? []) {
            const target = match.match(MODEL_IMPORT_TARGET)![1];
            // A feature reaching its own models through the alias is a separate
            // problem (it should be relative) and is not part of this freeze.
            if (target !== owner) {
              found.push(`${path.relative(SRC_FEATURES, file)} -> ${target}`);
            }
          }
        }
      }

      // Thrown rather than asserted so the guidance actually reaches whoever broke it —
      // Jest's expect() takes no message argument.
      found.sort();
      if (
        JSON.stringify(found) !==
        JSON.stringify(FROZEN_MODEL_ASSOCIATION_IMPORTS)
      ) {
        throw new Error(
          "Cross-feature model associations moved.\n" +
            "This list is frozen on purpose — see ADR-0044.\n" +
            "If the change is deliberate, update the list in this file and add a status note there saying why.\n" +
            `Found:\n  ${found.join("\n  ")}`,
        );
      }
      expect(found).toEqual(FROZEN_MODEL_ASSOCIATION_IMPORTS);
    });
  });

  // ADR-0115 (#320 Y45): the frozen imports above are associations. A repository reaches
  // another feature's table without importing anything, through the model registry
  // (`models.Metric`), and that went uncounted. A write there goes through the owning
  // feature's adapter instead (metric's settings row, Y44), so none is allowed; a read,
  // a join, a count, is frozen by the file that makes it, so a new one is a decision.
  // The check reads `models.<Name>` as it is written, and raw SQL is read below. It is a
  // tripwire, not a proof: a write through a row already held (`row.update`) is not read, and
  // the registry's other spellings are refused instead (#320 review).
  describe("cross-feature use of the model registry", () => {
    const MODEL_NAME = /modelName:\s*["'](\w+)["']/g;
    const REGISTRY_USE = /\bmodels\.([A-Z]\w*)(?:\.(\w+))?/g;
    const WRITES = new Set([
      "create",
      "bulkCreate",
      "update",
      "upsert",
      "destroy",
      "restore",
      "increment",
      "decrement",
      "truncate",
    ]);

    const FROZEN_REGISTRY_READS: string[] = [
      // example-domain:start
      "analytics/infrastructure/persistence/TrendRepositorySequelize.ts -> MetricLog",
      "analytics/infrastructure/persistence/VisualizationReadRepositorySequelize.ts -> Metric",
      "metric-log/infrastructure/persistence/repositories/MetricLogQueryRepositorySequelize.ts -> Metric",
      "metric-log/infrastructure/persistence/repositories/MetricLogRepositorySequelize.ts -> Metric",
      "metric-log/infrastructure/persistence/repositories/MetricLogStatsRepositorySequelize.ts -> Metric",
      "metric-settings/infrastructure/persistence/MetricSettingsRepositorySequelize.ts -> Metric",
      "metric/infrastructure/persistence/repositories/MetricReadRepositorySequelize.ts -> MetricCategory",
      "metric/infrastructure/persistence/repositories/MetricReadRepositorySequelize.ts -> MetricLog",
      "metric/infrastructure/persistence/repositories/MetricReadRepositorySequelize.ts -> MetricSettings",
      "metric/infrastructure/persistence/repositories/MetricRepositorySequelize.ts -> MetricCategory",
      // example-domain:end
    ];

    const isModelFile = (file: string) =>
      file.includes(`${path.sep}persistence${path.sep}models${path.sep}`);

    // Which feature registers each model, read from its models directory.
    const ownerOf = new Map<string, string>();
    for (const featureDir of featureDirs) {
      for (const file of getAllSourceFiles(featureDir).filter(isModelFile)) {
        for (const [, name] of fs
          .readFileSync(file, "utf-8")
          .matchAll(MODEL_NAME)) {
          ownerOf.set(name, path.basename(featureDir));
        }
      }
    }

    // Each use, outside the model files, of a model another feature owns. Associations
    // are the frozen imports above; a model no feature owns (ProcessedMessage) is shared.
    const crossFeatureUses = () => {
      const uses: { file: string; model: string; method?: string }[] = [];
      for (const featureDir of featureDirs) {
        const owner = path.basename(featureDir);
        for (const file of getAllSourceFiles(featureDir)) {
          if (isModelFile(file)) continue;
          const content = fs.readFileSync(file, "utf-8");
          for (const [, model, method] of content.matchAll(REGISTRY_USE)) {
            const modelOwner = ownerOf.get(model);
            if (!modelOwner || modelOwner === owner) continue;
            uses.push({
              file: path
                .relative(path.dirname(featureDir), file)
                .split(path.sep)
                .join("/"),
              model,
              method,
            });
          }
        }
      }
      return uses;
    };

    it("reaches the registry only as models.<Name>", () => {
      // `sequelize.model("Metric")` and the query interface, which takes a table's name,
      // reach any table too (#426 Y45).
      const OTHER_SPELLING =
        /\bmodels\s*\[|\bsequelize\.models\b|=\s*models\s*[;,)]|\}\s*=\s*models\b|\.model\(|\bgetQueryInterface\b/;
      for (const spelling of [
        'sequelize.model("Metric")',
        "sequelize.getQueryInterface()",
      ]) {
        expect(spelling).toMatch(OTHER_SPELLING);
      }
      const offenders = featureDirs
        .flatMap((dir) => getAllSourceFiles(dir))
        .filter((file) => !isModelFile(file))
        .filter((file) => OTHER_SPELLING.test(fs.readFileSync(file, "utf-8")))
        .map((file) => path.relative(SRC_FEATURES, file));
      expect(offenders).toEqual([]);
    });

    it("knows which feature owns each model", () => {
      // example-domain:start
      expect(ownerOf.get("Metric")).toBe("metric");
      expect(ownerOf.get("MetricSettings")).toBe("metric-settings");
      // example-domain:end
      expect(ownerOf.get("User")).toBe("auth");
    });

    it("writes no other feature's table", () => {
      const writes = crossFeatureUses()
        .filter((use) => use.method && WRITES.has(use.method))
        .map((use) => `${use.file} -> ${use.model}.${use.method}`);
      if (writes.length > 0) {
        throw new Error(
          "A feature writes another feature's table through the model registry.\n" +
            "Declare a port in the writing feature and have the owner provide the adapter, " +
            "wired in src/composition/ (ADR-0115).\n" +
            `Found:\n  ${writes.join("\n  ")}`,
        );
      }
      expect(writes).toEqual([]);
    });

    it(`reads another feature's table from the ${FROZEN_REGISTRY_READS.length} recorded files only`, () => {
      const actual = [
        ...new Set(crossFeatureUses().map((u) => `${u.file} -> ${u.model}`)),
      ].sort();
      if (JSON.stringify(actual) !== JSON.stringify(FROZEN_REGISTRY_READS)) {
        throw new Error(
          "Cross-feature reads through the model registry moved (ADR-0115).\n" +
            "If a new one is deliberate, add it to FROZEN_REGISTRY_READS and say why in the " +
            "pull request; if one went away, remove it.\n" +
            `Found:\n  ${actual.join("\n  ")}`,
        );
      }
      expect(actual).toEqual(FROZEN_REGISTRY_READS);
    });
  });

  // #426 Y45: raw SQL reaches another feature's table with no import and no use of the
  // registry, so ADR-0115's rule reads it as well. The SQL is taken from the strings of a
  // parsed file, so a comment is not read. As above, a write fails, and a read is frozen by
  // the file that makes it.
  describe("cross-feature raw SQL", () => {
    const FROZEN_SQL_READS: string[] = [
      // example-domain:start
      "analytics/infrastructure/persistence/VisualizationReadRepositorySequelize.ts -> metric_categories",
      "analytics/infrastructure/persistence/VisualizationReadRepositorySequelize.ts -> metric_settings",
      "analytics/infrastructure/persistence/VisualizationReadRepositorySequelize.ts -> metrics",
      "analytics/infrastructure/sql/visualization.dashboard.sql.ts -> metric_logs",
      "analytics/infrastructure/sql/visualization.sql.ts -> metric_logs",
      "metric-category/infrastructure/persistence/metric-count.ts -> metrics",
      "metric/infrastructure/persistence/repositories/MetricReadRepositorySequelize.ts -> metric_logs",
      // example-domain:end
    ];

    // Which feature owns each table, read from its models.
    const ownerOf = new Map<string, string>();
    for (const featureDir of featureDirs) {
      for (const file of getAllSourceFiles(featureDir)) {
        for (const [, table] of fs
          .readFileSync(file, "utf-8")
          .matchAll(/tableName:\s*["'](\w+)["']/g)) {
          ownerOf.set(table, path.basename(featureDir));
        }
      }
    }

    // What a string expression spells: a template or a concatenation as one text, with
    // `${}` for a value only known at run time.
    const textOf = (node: ts.Node): string => {
      if (ts.isStringLiteralLike(node)) return node.text;
      if (ts.isParenthesizedExpression(node)) return textOf(node.expression);
      if (ts.isTemplateExpression(node)) {
        return node.templateSpans.reduce(
          (text, { expression, literal }) =>
            text + textOf(expression) + literal.text,
          node.head.text,
        );
      }
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.PlusToken
      ) {
        return textOf(node.left) + textOf(node.right);
      }
      return "${}";
    };
    const stringsIn = (content: string): string[] => {
      const found: string[] = [];
      const visit = (node: ts.Node): void => {
        const text = textOf(node);
        if (text !== "${}") found.push(text);
        ts.forEachChild(node, visit);
      };
      visit(
        ts.createSourceFile("file.ts", content, ts.ScriptTarget.Latest, true),
      );
      return found;
    };

    const NAME = String.raw`(?:"?public"?\s*\.\s*)?"?(\w+|\$\{\})"?(?![\w."])`;
    const WRITE = new RegExp(
      String.raw`\b(?:insert\s+into|merge\s+into|delete\s+from|truncate(?:\s+table)?)\s+(?:only\s+)?${NAME}` +
        String.raw`|\bupdate\s+(?:only\s+)?${NAME}(?=[^]*\bset\b)`,
      "gi",
    );
    const READ = new RegExp(
      String.raw`(?:\b(?:from|join|using)\s+|,\s*)(?:only\s+|lateral\s+)?${NAME}`,
      "gi",
    );
    // Prose says "from" and "update" too, so a string counts once it holds a statement, or
    // the FROM or the join of one.
    const STATEMENT =
      /^\s*from\s|\bselect\b[^]*\bfrom\b|\bjoin\b[^]*\bon\b|\binsert\s+into\b|\bmerge\s+into\b|\bdelete\s+from\b|\bupdate\b[^]*\bset\b|\btruncate\s/i;
    // Not a table's FROM: `IS DISTINCT FROM x`, `EXTRACT(EPOCH FROM x)`, `SUBSTRING(x FROM 2)`.
    const OTHER_FROM =
      /\bdistinct\s+from\b|\b(?:extract|substring|trim|overlay)\s*\([^()]*\bfrom\b/gi;

    /** The tables `content` names in SQL that `feature` does not own, and names it hides. */
    const sqlUses = (feature: string, content: string) => {
      const uses = {
        reads: new Set<string>(),
        writes: new Set<string>(),
        hidden: [] as string[],
      };
      for (const text of stringsIn(content)) {
        if (!STATEMENT.test(text)) continue;
        const sql = text.replace(OTHER_FROM, " ");
        const collect = (into: Set<string>, matches: Iterable<string[]>) => {
          for (const [clause, ...names] of matches) {
            const table = names.find(Boolean)!.toLowerCase();
            // A value in a list is a value; after a keyword it is a table.
            if (table === "${}" && !clause.startsWith(",")) {
              uses.hidden.push(clause.replace(/\s+/g, " "));
            }
            const owner = ownerOf.get(table);
            if (owner && owner !== feature) into.add(table);
          }
        };
        collect(uses.writes, sql.matchAll(WRITE));
        collect(uses.reads, sql.replace(WRITE, " ").matchAll(READ));
      }
      return {
        reads: [...uses.reads].sort(),
        writes: [...uses.writes].sort(),
        hidden: [...new Set(uses.hidden)],
      };
    };

    const usesByFile = () =>
      featureDirs.flatMap((featureDir) =>
        getAllSourceFiles(featureDir).map((file) => ({
          file: path
            .relative(path.dirname(featureDir), file)
            .split(path.sep)
            .join("/"),
          ...sqlUses(path.basename(featureDir), fs.readFileSync(file, "utf-8")),
        })),
      );

    it("knows which feature owns each table", () => {
      expect(ownerOf.get("users")).toBe("auth");
      expect(ownerOf.get("memberships")).toBe("auth");
    });

    it.each<[string, string[]]>([
      ["`SELECT 1 FROM users u`", ["users"]],
      ['\'select 1 from "public"."users" u\'', ["users"]],
      ["`SELECT 1 FROM public.users`", ["users"]],
      [
        "`SELECT 1 FROM users u\n  LEFT JOIN memberships m ON true`",
        ["memberships", "users"],
      ],
      ["`SELECT 1 FROM users u, organizations o`", ["organizations", "users"]],
      ["`SELECT 1 FROM (SELECT 2) x, organizations`", ["organizations"]],
      [
        "`LEFT JOIN organizations o ON o.id = m.organization_id`",
        ["organizations"],
      ],
      ["['SELECT 1', 'FROM users u'].join(' ')", ["users"]],
      ["'(SELECT COUNT(*) FROM ' + '\"users\" u)'", ["users"]],
      ["`SELECT ${column} FROM organizations`", ["organizations"]],
      ["`SELECT ${sql ? `a FROM b` : ''} FROM users`", ["users"]],
      [
        "`SELECT 1 WHERE EXISTS (${`SELECT 1 FROM organizations`})`",
        ["organizations"],
      ],
    ])("reads the tables of %s", (sql, tables) => {
      expect(sqlUses("another", `const q = ${sql};`)).toEqual({
        reads: tables,
        writes: [],
        hidden: [],
      });
    });

    it.each([
      "`INSERT INTO users (id) VALUES (:id)`",
      '`insert into "public"."users" (id) values (:id)`',
      "`UPDATE users SET name = :name`",
      "`UPDATE ONLY users AS m SET name = :name`",
      "`DELETE FROM users WHERE id = :id`",
      "`TRUNCATE users`",
      "`TRUNCATE TABLE users`",
      "`MERGE INTO users USING (SELECT 1) s ON true WHEN MATCHED THEN DO NOTHING`",
    ])("sees the write of %s", (sql) => {
      expect(sqlUses("another", `const q = ${sql};`)).toEqual({
        reads: [],
        writes: ["users"],
        hidden: [],
      });
    });

    it.each([
      "`SELECT 1 FROM ${table}`",
      "`SELECT 1 FROM x JOIN ${table} t ON true`",
      "'SELECT 1 FROM ' + table",
      '`INSERT INTO "${table}" (id) VALUES (1)`',
      "`UPDATE ${table} SET a = 1`",
    ])("refuses a table's name it cannot read: %s", (sql) => {
      expect(sqlUses("another", `const q = ${sql};`).hidden).toHaveLength(1);
    });

    it.each([
      ["a comment", "// SELECT 1 FROM users\n/* UPDATE users SET a = 1 */"],
      ["a longer name", "q(`SELECT 1 FROM active_users u`)"],
      ["a column", "q(`SELECT a.x, users.id FROM a`)"],
      ["a message", 'fail("Could not update users from organizations, users")'],
      ["a message's value", "fail(`Could not move it from ${a} to ${b}`)"],
      ["a comparison", "q(`SELECT 1 FROM a WHERE b IS DISTINCT FROM ${c}`)"],
      ["a date part", "q(`SELECT EXTRACT(EPOCH FROM ${c}) FROM a`)"],
      ["a part of a text", "q(`SELECT SUBSTRING(b FROM ${c}) FROM a`)"],
      ["a value in a list", "q(`SELECT 1 FROM a WHERE b IN (1, ${c})`)"],
    ])("leaves %s alone", (_what, content) => {
      expect(sqlUses("another", content)).toEqual({
        reads: [],
        writes: [],
        hidden: [],
      });
    });

    it("leaves a feature's own tables alone", () => {
      expect(
        sqlUses(
          "auth",
          "q(`UPDATE users SET a = 1`); q(`SELECT 1 FROM memberships`);",
        ),
      ).toEqual({ reads: [], writes: [], hidden: [] });
    });

    it("writes no other feature's table", () => {
      const writes = usesByFile().flatMap(({ file, writes: tables }) =>
        tables.map((table) => `${file} -> ${table}`),
      );
      if (writes.length > 0) {
        throw new Error(
          "A feature writes another feature's table in raw SQL.\n" +
            "Declare a port in the writing feature and have the owner provide the adapter, " +
            "wired in src/composition/ (ADR-0115).\n" +
            `Found:\n  ${writes.join("\n  ")}`,
        );
      }
      expect(writes).toEqual([]);
    });

    it("writes out the name of every table it uses in SQL", () => {
      const hidden = usesByFile().flatMap(({ file, hidden: clauses }) =>
        clauses.map((clause) => `${file}: ${clause}`),
      );
      if (hidden.length > 0) {
        throw new Error(
          "A table's name comes from a variable, so this check cannot tell whose it is.\n" +
            "Write the name out in the SQL (ADR-0115).\n" +
            `Found:\n  ${hidden.join("\n  ")}`,
        );
      }
      expect(hidden).toEqual([]);
    });

    it(`reads another feature's table in the ${FROZEN_SQL_READS.length} recorded places only`, () => {
      const actual = usesByFile()
        .flatMap(({ file, reads }) =>
          reads.map((table) => `${file} -> ${table}`),
        )
        .sort();
      if (JSON.stringify(actual) !== JSON.stringify(FROZEN_SQL_READS)) {
        throw new Error(
          "Cross-feature reads in raw SQL moved (ADR-0115).\n" +
            "If a new one is deliberate, add it to FROZEN_SQL_READS and say why in the " +
            "pull request; if one went away, remove it.\n" +
            `Found:\n  ${actual.join("\n  ")}`,
        );
      }
      expect(actual).toEqual(FROZEN_SQL_READS);
    });
  });

  // architecture-boundaries D-01 (X48): two features that import each other can only be
  // built and tested together. A feature that needs another's work declares a port for it
  // (ADR-0023). Model imports are frozen above, so they do not count here.
  describe("no two features depend on each other both ways", () => {
    it("reads a relative import into another feature's public.ts as an edge", () => {
      const from = path.join(
        SRC_FEATURES,
        "public/metric-log/infrastructure/http/controller.ts",
      );
      const content = [
        'import { A } from "../../../metric/public.js";',
        "import { B } from '@/features/metric-settings/public.js';",
        'import { C } from "@/features/public/analytics/public.js";',
        'import { D } from "../../application/ports/MetricAccessPort.js";',
      ].join("\n");
      expect(importedFeatures(from, content)).toEqual([
        { target: "metric-settings", rest: "/public.js" },
        { target: "analytics", rest: "/public.js" },
        { target: "metric", rest: "/public.js" },
        {
          target: "metric-log",
          rest: "/application/ports/MetricAccessPort.js",
        },
      ]);
    });

    it("finds no pair", () => {
      const edges = new Set<string>();
      for (const featureDir of featureDirs) {
        const owner = path.basename(featureDir);
        for (const file of getAllSourceFiles(featureDir)) {
          const content = fs.readFileSync(file, "utf-8");
          for (const { target, rest } of importedFeatures(file, content)) {
            if (target === owner) continue;
            if (rest.startsWith("/infrastructure/persistence/models/"))
              continue;
            edges.add(`${owner} -> ${target}`);
          }
        }
      }

      const pairs = [...edges]
        .map((edge) => edge.split(" -> "))
        .filter(([a, b]) => a < b && edges.has(`${b} -> ${a}`))
        .map(([a, b]) => `${a} <-> ${b}`)
        .sort();

      // B-88's two pairs, frozen here until metric-access-wiring D-01.
      expect(pairs).toEqual([]);
    });

    // metric-access-wiring D-02: both pairs began as a feature.ts defaulting to another
    // feature's adapter. One feature's adapter reaches another through src/composition/
    // (ADR-0056), so a composition root names no feature but its own.
    it("finds no feature.ts that imports another feature", () => {
      const offenders: string[] = [];
      for (const featureDir of featureDirs) {
        const owner = path.basename(featureDir);
        const file = path.join(featureDir, "feature.ts");
        if (!fs.existsSync(file)) continue;
        const content = fs.readFileSync(file, "utf-8");
        for (const { target } of importedFeatures(file, content)) {
          if (target !== owner) {
            offenders.push(`${path.relative(SRC_FEATURES, file)} -> ${target}`);
          }
        }
      }
      expect(offenders).toEqual([]);
    });
  });

  // ADR-0045: importing a feature module must construct nothing. A router, feature or
  // middleware built at module scope runs during import, so a sibling that is still
  // mid-evaluation hands it `undefined` — "Route.post() requires a callback function"
  // or "MetricAccessSequelize is not a constructor". Construction belongs in server.ts
  // (routers) or behind a lazy getter (controllers, authMiddleware).
  describe("feature modules construct nothing on import", () => {
    const TOP_LEVEL_CONSTRUCTION =
      /^(?:export\s+)?(?:const|let|var)\s+\w+(?:\s*:[^=\n]+)?\s*=\s*(?:create\w*(?:Router|Middleware)|build\w*Feature|Router)\s*\(/gm;

    it("has no module-scope router, feature or middleware construction", () => {
      const offenders: string[] = [];
      for (const file of getAllSourceFiles(SRC_FEATURES)) {
        const content = fs.readFileSync(file, "utf-8");
        for (const match of content.match(TOP_LEVEL_CONSTRUCTION) ?? []) {
          offenders.push(
            `${path.relative(SRC_FEATURES, file)}: ${match.trim()}`,
          );
        }
      }

      if (offenders.length > 0) {
        throw new Error(
          "Feature modules must construct nothing at import time (ADR-0045).\n" +
            "Export a create*Router factory and call it in src/app.ts, or build the feature\n" +
            "behind a lazy getter (`feature ??= buildXFeature()`).\n" +
            `Found:\n  ${offenders.sort().join("\n  ")}`,
        );
      }
      expect(offenders).toEqual([]);
    });
  });

  // #320 Y46: six domain files threw a plain Error, which the error handler answers as a
  // 500. A domain refuses with a DomainError kind (ADR-0068); the edge picks the status.
  describe("domain code throws a DomainError", () => {
    const SRC = path.resolve(__dirname, "../../src");
    const PLAIN_ERROR = /\bnew\s+Error\s*\(/;
    const domainFiles = [
      ...featureDirs.flatMap((dir) =>
        getAllSourceFiles(path.join(dir, "domain")),
      ),
      ...getAllSourceFiles(path.join(SRC, "shared/domain")),
      ...getAllSourceFiles(path.join(SRC, "types/domain")),
    ];

    it("finds domain files to check", () => {
      expect(domainFiles.length).toBeGreaterThan(10);
    });

    it("constructs no plain Error", () => {
      const offenders = domainFiles
        .filter((file) => PLAIN_ERROR.test(fs.readFileSync(file, "utf-8")))
        .map((file) => path.relative(SRC, file).split(path.sep).join("/"));
      expect(offenders).toEqual([]);
    });
  });

  // #424 K44: five repositories threw a plain Error for a row that was gone, so a request
  // that lost a race with a delete was answered 500. A missing row is a NotFoundError; a
  // plain Error is for a rule this code must never break, and each one is listed. Model
  // validators throw plain ones too, which Sequelize turns into a ValidationError.
  describe("persistence throws a plain Error only for a broken invariant", () => {
    const persistenceFiles = featureDirs
      .flatMap((dir) =>
        getAllSourceFiles(path.join(dir, "infrastructure/persistence")),
      )
      .filter((file) => !file.includes(`${path.sep}models${path.sep}`));

    it("finds persistence files to check", () => {
      expect(persistenceFiles.length).toBeGreaterThan(5);
    });

    it("throws no other", () => {
      const thrown = persistenceFiles.flatMap((file) =>
        [
          ...fs
            .readFileSync(file, "utf-8")
            .matchAll(/\bnew\s+Error\s*\(\s*(["'`])(.*?)\1/gs),
        ].map(([, , message]) => `${path.basename(file)}: ${message}`),
      );
      const calls = persistenceFiles.flatMap((file) =>
        [...fs.readFileSync(file, "utf-8").matchAll(/\bnew\s+Error\s*\(/g)].map(
          () => path.basename(file),
        ),
      );

      expect(thrown.sort()).toEqual([
        // example-domain:start
        "MetricReadMapper.ts: Metric is missing the required userId. This indicates a data integrity issue.",
        // example-domain:end
        "UserRepositorySequelize.ts: A password is saved only inside a transaction.",
      ]);
      // One whose message is not a literal would be missing above.
      expect(calls).toHaveLength(thrown.length);
    });
  });

  // boundary-rule-residuals D-09 (audit R11): the alias was declared four times, and
  // the domain repositories took it from an application port.
  describe("the transaction type is declared once", () => {
    it("only src/shared/domain/PersistenceTransaction.ts declares it", () => {
      const src = path.resolve(__dirname, "../../src");
      const declaring = getAllSourceFiles(src)
        .filter((file) =>
          /\b(?:type|interface)\s+PersistenceTransaction\b/.test(
            fs.readFileSync(file, "utf-8"),
          ),
        )
        .map((file) => path.relative(src, file));

      expect(declaring).toEqual(["shared/domain/PersistenceTransaction.ts"]);
    });
  });

  // #320 Y49: metric-settings' persistence mapper built the HTTP response bodies too, so
  // the database side exported HTTP's shapes. A response is built under http/.
  describe("persistence mappers know nothing of HTTP", () => {
    // Both places a feature keeps them in: the second went unread until #446 (H42).
    const mapperFiles = featureDirs.flatMap((dir) =>
      ["infrastructure/persistence/mappers", "infrastructure/mappers"].flatMap(
        (mappers) => getAllSourceFiles(path.join(dir, mappers)),
      ),
    );

    it("finds persistence mappers to check", () => {
      expect(mapperFiles.length).toBeGreaterThan(0);
    });

    it("import nothing from http/ and build no response DTO", () => {
      const offenders = mapperFiles
        .filter((file) => {
          const content = fs.readFileSync(file, "utf-8");
          return (
            /from\s+["'][^"']*\/http\//.test(content) ||
            /\bResponseDTO\b/.test(content)
          );
        })
        .map((file) => path.relative(SRC_FEATURES, file));
      expect(offenders).toEqual([]);
    });
  });

  describe("legacy mappers directory does not exist", () => {
    it("src/utils/mappers/ does not exist", () => {
      const mappersDir = path.resolve(__dirname, "../../src/utils/mappers");
      expect(fs.existsSync(mappersDir)).toBe(false);
    });
  });

  describe("admin feature directory does not exist", () => {
    it("src/features/admin/ does not exist", () => {
      const adminDir = path.join(SRC_FEATURES, "admin");
      expect(fs.existsSync(adminDir)).toBe(false);
    });
  });

  // ADR-0056 (audit R5): the worker once wired the metric-log handler by hand, with a
  // no-op where the HTTP server had the real analytics invalidator, so queued jobs left
  // charts stale. Entry points take the feature from src/composition/ instead.
  describe("entry points share one wiring", () => {
    const SRC = path.resolve(__dirname, "../../src");

    // #319 Y67: a required Redis gone for good stops the API through its own
    // shutdown, never a bare exit from the Redis client. Its work in progress is
    // finished: only an error nothing caught is a crash, which skips that (#425 K64).
    // The worker sends email without Redis, so it registers nothing and goes on
    // (#447 H62, ADR-0142).
    it("hands Redis giving up to the API's shutdown, and to no other process's", () => {
      const source = (file: string) =>
        fs.readFileSync(path.join(SRC, file), "utf-8");
      expect(source("server.ts")).toMatch(
        /onRedisGivenUp\(\(\) => \{\s*void shutdown\("redisUnavailable", "failed"\)/,
      );
      expect(
        getAllSourceFiles(SRC)
          .filter((file) =>
            /^\s*onRedisGivenUp\(/m.test(fs.readFileSync(file, "utf-8")),
          )
          .map((file) => path.relative(SRC, file)),
      ).toEqual(["server.ts"]);
      for (const entry of ["server.ts", "worker.ts"]) {
        for (const event of ["uncaughtException", "unhandledRejection"]) {
          expect(source(entry)).toMatch(
            new RegExp(
              `process\\.on\\("${event}"[^}]*void shutdown\\("[^"]+", "crashed"\\)`,
            ),
          );
        }
        expect(source(entry).match(/shutdown\([^)]*"crashed"\)/g)).toHaveLength(
          2,
        );
        // #376: createShutdown's own flush sends Sentry's reports with the logs.
        expect(source(entry)).not.toMatch(/\bflush:/);
      }
      expect(source("utils/redis-client.ts")).not.toMatch(/process\.exit\(/);
    });
    const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf-8");

    // #376 (audit 2026-11-29 Y62): no consumer reads the parking queue, so this is all
    // that says a job is still in it. Closed by the steps worker-shutdown.test.ts runs.
    it("src/worker.ts watches the parking queue, and hands the monitor to its shutdown", () => {
      const worker = read("worker.ts");
      expect(worker).toMatch(/parkingMonitor = new ParkingDepthMonitor\(\)/);
      expect(worker).toMatch(
        /buildWorkerShutdownSteps\(\(\) => \(\{[^}]*\bparkingMonitor,/,
      );
      expect(read("server.ts")).toMatch(/steps: buildServerShutdownSteps\(/);
    });

    // #561: jobs that pile up show in a metric. The API reads the queues, since a worker that is
    // down could not, and only with telemetry running.
    it("the API reports the queues and closes their monitor, and the worker reports its slots", () => {
      const server = read("server.ts");
      expect(server).toMatch(
        /if \(env\.RABBITMQ_ENABLED\) \{[^}]*if \(isTelemetryRunning\(\)\) \{[^}]*new QueueDepthMonitor\(\);\s*observeJobQueues\(\(\) => monitor\.readings\);\s*queueMonitor = monitor;/,
      );
      expect(server).toMatch(
        /buildServerShutdownSteps\(\(\) => \(\{[^}]*\bqueueMonitor,/,
      );
      expect(read("worker.ts")).toMatch(/^ {2}observeJobSlots\(slots\);$/m);
      expect(read("worker.ts")).not.toContain("QueueDepthMonitor");
    });

    const IMPORT_SPECIFIER = /(?:from\s+|import\s*\(\s*|import\s+)"([^"]+)"/g;
    const featureInternalImports = (content: string): string[] =>
      [...content.matchAll(IMPORT_SPECIFIER)]
        .map(([, specifier]) => specifier)
        .filter((specifier) =>
          /features\/.*\/(?:domain|application|infrastructure)\//.test(
            specifier,
          ),
        );

    // example-domain:start
    const NOOP = "NoopVisualizationInvalidation";
    const NOOP_ALLOWED = [
      "shared/application/ports/VisualizationInvalidationPort.ts",
      "features/public/metric-log/feature.ts",
    ];
    const noopReferences = (files: Record<string, string>): string[] =>
      Object.entries(files)
        .filter(
          ([rel, content]) =>
            content.includes(NOOP) && !NOOP_ALLOWED.includes(rel),
        )
        .map(([rel]) => rel);
    // example-domain:end

    it("flags an import into a feature's internals, in either spelling", () => {
      expect(
        featureInternalImports(
          [
            'import { A } from "@/features/metric-log/infrastructure/cache/A.js";',
            'import { B } from "./features/public/metric-log/application/B.js";',
            'import { C } from "./composition/metric-log.js";',
            'import { D } from "@/features/metric-log/index.js";',
          ].join("\n"),
        ),
      ).toEqual([
        "@/features/metric-log/infrastructure/cache/A.js",
        "./features/public/metric-log/application/B.js",
      ]);
    });

    // ADR-0100 (#310): the slots bound the jobs the whole worker runs at once,
    // so every consumer takes the one instance, sized from the pool.
    it("src/worker.ts gives every consumer the one set of job slots", () => {
      const worker = read("worker.ts");
      const consumers = worker.split("new RabbitMQConsumer({").slice(1);

      expect(worker.match(/new JobSlots\(/g)).toHaveLength(1);
      expect(worker).toContain("new JobSlots(env.DB_POOL_MAX)");
      expect(consumers.length).toBeGreaterThan(0);
      for (const options of consumers) {
        expect(options.slice(0, options.indexOf("})"))).toMatch(
          /^\s*slots,\s*$/m,
        );
      }
    });

    // ADR-0153 (#242): bulk jobs leave slots free for the emails. A new consumer says
    // which it is, since one that forgets could take every slot.
    it("src/worker.ts says of every consumer whether its jobs are bulk", () => {
      const consumers = read("worker.ts")
        .split("new RabbitMQConsumer({")
        .slice(1);

      expect(consumers.length).toBeGreaterThan(0);
      for (const options of consumers) {
        expect(options.slice(0, options.indexOf("})"))).toMatch(
          /^\s*bulk: (?:true|false),\s*$/m,
        );
      }
    });

    // ADR-0105, ADR-0108 (#310, X62 of 2026-11-29 and 2026-12-04): no email job sends
    // inside its transaction. The worker's email handlers and the API's fallbacks go
    // through runOnceThenSend, which commits the job's record pending, sends holding no
    // connection, then marks it complete. Only a job with no send, the dummy logs, calls
    // runOnce itself. A file that so much as names runOnce is a caller: a destructured or
    // bracketed call is caught too (review L2). A new queue handler is added by name.
    const RUN_ONCE_ALLOWED = [
      "shared/application/ports/MessageIdempotencyPort.ts",
      "shared/infrastructure/queue/SequelizeMessageIdempotency.ts",
      "shared/application/messaging/run-once-then-send.ts",
      // example-domain:start
      "features/public/metric-log/application/use-cases/GenerateDummyMetricLogsHandler.ts",
      // example-domain:end
    ];
    const filesMatching = (pattern: RegExp) =>
      getAllSourceFiles(SRC)
        .filter((file) => pattern.test(fs.readFileSync(file, "utf-8")))
        .map((file) => path.relative(SRC, file));

    it("names runOnce only in a queue handler, runOnceThenSend and the port", () => {
      for (const rel of RUN_ONCE_ALLOWED) {
        expect(fs.existsSync(path.join(SRC, rel))).toBe(true);
      }
      expect(
        filesMatching(/\brunOnce\b/).filter(
          (rel) => !RUN_ONCE_ALLOWED.includes(rel),
        ),
      ).toEqual([]);
    });

    // Releasing a record undoes the dedup: only a job whose send failed may. Completing
    // one says its email went out: only the job that sent it may (ADR-0108).
    it("releases a processed message only from runOnceThenSend", () => {
      expect(filesMatching(/idempotency\??\s*\.\s*release\b/)).toEqual([
        "shared/application/messaging/run-once-then-send.ts",
      ]);
    });

    it("completes a pending message only from runOnceThenSend", () => {
      expect(filesMatching(/idempotency\??\s*\.\s*complete\b/)).toEqual([
        "shared/application/messaging/run-once-then-send.ts",
      ]);
    });

    // #391 Q44: the send after a failed publish was written out five times, twice in the
    // composition root. Each email's use case calls the one helper now.
    it("sends after a failed publish only through runUnpublishedSend", () => {
      const helper = "shared/application/messaging/run-once-then-send.ts";
      expect(filesMatching(/\brunOnceThenSend\s*[(<]/)).toEqual([helper]);
      expect(filesMatching(/\brunUnpublishedSend\s*[(<]/).sort()).toEqual([
        "features/shared/auth/application/use-cases/InviteUserToOrganization.ts",
        "features/shared/auth/application/use-cases/RequestEmailChange.ts",
        "features/shared/auth/application/use-cases/RequestPasswordReset.ts",
        "features/shared/auth/application/use-cases/ScheduleAccountNotice.ts",
        "features/shared/auth/application/use-cases/ScheduleEmailVerification.ts",
        helper,
      ]);
    });

    it("runs every worker email handler through runQueuedSend", () => {
      const handlers = getAllSourceFiles(SRC)
        .map((file) => path.relative(SRC, file))
        .filter((rel) =>
          /^features\/shared\/auth\/application\/use-cases\/Send\w+Handler\.ts$/.test(
            rel,
          ),
        );
      expect(handlers).toHaveLength(5);
      for (const rel of handlers) {
        expect(fs.readFileSync(path.join(SRC, rel), "utf-8")).toMatch(
          /\brunQueuedSend\(/,
        );
      }
    });

    it("src/worker.ts imports no feature internals", () => {
      expect(featureInternalImports(read("worker.ts"))).toEqual([]);
    });

    // example-domain:start
    it("flags the no-op invalidator outside its two allowed files", () => {
      expect(
        noopReferences({
          "worker.ts": `new MetricLogCacheRedis(new ${NOOP}())`,
          "features/public/metric-log/feature.ts": `new ${NOOP}()`,
          "server.ts": "nothing here",
        }),
      ).toEqual(["worker.ts"]);
    });

    it("no file in src/ reaches for the no-op invalidator", () => {
      const files = Object.fromEntries(
        getAllSourceFiles(SRC).map((file) => [
          path.relative(SRC, file).split(path.sep).join("/"),
          fs.readFileSync(file, "utf-8"),
        ]),
      );
      expect(noopReferences(files)).toEqual([]);
    });

    // The server's features are built in composition/features.ts (ADR-0072).
    it.each(["composition/features.ts", "worker.ts"])(
      "%s takes the metric-log feature from the shared wiring",
      (entry) => {
        const content = read(entry);
        expect(content).toContain("buildWiredMetricLogFeature(");
        expect(content).not.toMatch(/\bbuildMetricLogFeature\(/);
      },
    );
    // example-domain:end

    // The server queues the verification email and the worker sends it
    // (ADR-0067); one wiring keeps the two sides of the queue the same.
    it.each(["composition/features.ts", "worker.ts"])(
      "%s takes the auth feature from the shared wiring",
      (entry) => {
        const content = read(entry);
        expect(content).toContain("buildWiredAuthFeature(");
        expect(content).not.toMatch(/\bbuildAuthFeature\(/);
      },
    );

    // example-domain:start
    it.each(["server.ts", "worker.ts"])(
      "%s neither imports the metric-log factory nor builds its cache",
      (entry) => {
        const content = read(entry);
        const specifiers = [...content.matchAll(IMPORT_SPECIFIER)].map(
          ([, specifier]) => specifier,
        );
        expect(
          specifiers.filter((s) => /metric-log\/feature(?:\.js)?$/.test(s)),
        ).toEqual([]);
        expect(content).not.toContain("MetricLogCacheRedis");
      },
    );
    // example-domain:end

    // index.ts exports the router, which loads express and every rate limiter. The
    // worker imports src/composition/, so that must stay out of its import chain.
    const viaIndex = (content: string): string[] =>
      [...content.matchAll(IMPORT_SPECIFIER)]
        .map(([, specifier]) => specifier)
        .filter(
          (s) =>
            /features\//.test(s) && !/\/(?:feature|public)(?:\.js)?$/.test(s),
        );

    it("flags a composition import through a feature's index.ts or internals", () => {
      expect(
        viaIndex(
          [
            'import { A } from "@/features/analytics/index.js";',
            'import { B } from "@/features/analytics";',
            'import { C } from "@/features/analytics/infrastructure/cache/C.js";',
            'import { D } from "@/features/analytics/public.js";',
            'import { E } from "@/features/metric-log/feature.js";',
          ].join("\n"),
        ),
      ).toEqual([
        "@/features/analytics/index.js",
        "@/features/analytics",
        "@/features/analytics/infrastructure/cache/C.js",
      ]);
    });

    it("src/composition/ imports features through feature.ts or public.ts only", () => {
      const offenders = getAllSourceFiles(
        path.join(SRC, "composition"),
      ).flatMap((file) => viaIndex(fs.readFileSync(file, "utf-8")));
      expect(offenders).toEqual([]);
    });

    it("src/server.ts calls no test hook", () => {
      expect(read("server.ts")).not.toMatch(/ForTest\b/);
    });

    // ADR-0072 (register rows B-32, B-34): a feature is handed to its router. A
    // controller that kept a module-level slot, filled on first use and swapped by a
    // hook, let an entry point that skipped the hook run an unwired feature.
    describe("features are handed to their routers", () => {
      const httpFiles = () =>
        getAllSourceFiles(path.join(SRC, "features")).filter((file) =>
          file.includes(`${path.sep}infrastructure${path.sep}http${path.sep}`),
        );

      it("no file in src/ exports a test hook or an install hook", () => {
        const offenders = getAllSourceFiles(SRC).filter((file) =>
          /export\s+(const|function)\s+(\w+ForTest|install\w*Feature)\b/.test(
            fs.readFileSync(file, "utf-8"),
          ),
        );
        expect(offenders).toEqual([]);
      });

      it("no controller keeps a feature in a module-level slot", () => {
        const offenders = httpFiles().filter((file) =>
          /^let\s+\w*[fF]eature\b|[fF]eature\s*\?\?=/m.test(
            fs.readFileSync(file, "utf-8"),
          ),
        );
        expect(offenders).toEqual([]);
      });

      it("no controller builds a feature", () => {
        const offenders = httpFiles().filter((file) =>
          /\bbuild\w*Feature\(/.test(fs.readFileSync(file, "utf-8")),
        );
        expect(offenders).toEqual([]);
      });

      it("server.ts builds the features once and hands them to createApp", () => {
        const server = read("server.ts");
        expect(server).toMatch(
          /const features = buildWiredFeatures\(\{ messageQueue \}\);/,
        );
        expect(server).toContain("createApp(features)");
        expect(server.match(/buildWiredFeatures\(/g)).toHaveLength(1);
      });

      it("one auth feature serves the auth, organization, invite and membership routers", () => {
        const app = read("app.ts");
        for (const router of [
          "createAuthRouter",
          "createOrganizationRouter",
          "createInviteRouter",
          "createMembershipRouter",
        ]) {
          expect(app).toContain(`${router}(features.auth)`);
        }
      });
    });

    // ADR-0061: the order of the global middleware lives in mountHttpPipeline.
    describe("the global middleware is mounted in one place", () => {
      const PIPELINE = "shared/middleware/http-pipeline.ts";
      const sources = (): [string, string][] => {
        const out: [string, string][] = [];
        const walk = (dir: string) => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.(ts|js|mjs|cjs)$/.test(entry.name)) {
              out.push([
                path.relative(SRC, full).split(path.sep).join("/"),
                fs.readFileSync(full, "utf-8"),
              ]);
            }
          }
        };
        walk(SRC);
        return out;
      };

      // createApp assembles the app, server.ts and every test app alike (ADR-0072).
      it("src/app.ts hands the real limiter to mountHttpPipeline and mounts nothing ahead of it", () => {
        const server = read("app.ts");
        const call = server.indexOf("mountHttpPipeline(app,");

        expect(call).toBeGreaterThan(-1);
        expect(server.slice(call)).toMatch(/limiter:\s*globalRateLimiter\b/);
        // No middleware or route is registered on the app before the pipeline.
        expect(server.slice(0, call)).not.toMatch(
          /\bapp\.(use|get|post|put|patch|delete|all|options|head)\(/,
        );
        // The limiter is mounted by the pipeline and nowhere else.
        expect(server.match(/globalRateLimiter/g)).toHaveLength(2);
      });

      // A parser mounted anywhere else, a feature router included, would read a
      // body outside the order: before the request is counted, or on a probe.
      it("only the pipeline imports a body or cookie parser", () => {
        const PARSER_PACKAGES =
          /from\s+["'](body-parser|cookie-parser|multer|busboy|formidable|express-fileupload|raw-body)["']/;
        const EXPRESS_PARSER =
          /\b(express|bodyParser)\s*\.\s*(json|urlencoded|raw|text)\s*\(|import\s*(?:express\s*,\s*)?\{[^}]*\b(json|urlencoded|raw|text)\b[^}]*\}\s*from\s*["']express["']/;

        const offenders = sources()
          .filter(([file]) => file !== PIPELINE)
          .filter(
            ([, text]) =>
              PARSER_PACKAGES.test(text) || EXPRESS_PARSER.test(text),
          )
          .map(([file]) => file);

        expect(offenders).toEqual([]);
        // The check reads real files: the pipeline itself is caught by both patterns.
        const pipeline = read(PIPELINE);
        expect(PARSER_PACKAGES.test(pipeline)).toBe(true);
        expect(EXPRESS_PARSER.test(pipeline)).toBe(true);
      });

      // ADR-0138: nothing collapses a repeated parameter, so a handler that read the raw
      // query would get a list where it expects a string. The schemas refuse one. #424 K43:
      // the trends handler read its raw path id, so params and the body are held the same way.
      it.each([
        ["query", []],
        ["params", []],
        // Both run ahead of validation: one counts by the address in the body, the other
        // refuses a body that is no object.
        [
          "body",
          [
            "shared/middleware/rate-limiter.ts",
            "shared/middleware/require-json-object.ts",
          ],
        ],
      ])("only the middleware reads the raw %s", (part, others) => {
        const RAW = new RegExp(
          `\\b(req|request)\\s*(\\.\\s*${part}\\b|\\[\\s*["']${part}["']\\s*\\])` +
            `|\\{[^{}]*\\b${part}\\b[^{}]*\\}\\s*=\\s*(req|request)\\b(?!\\s*[.(])`,
        );
        const code = (text: string) =>
          text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

        const readers = sources()
          .filter(([, text]) => RAW.test(code(text)))
          .map(([file]) => file);

        expect(readers.sort()).toEqual([
          ...others,
          "shared/middleware/validated.ts",
          "shared/middleware/validation.ts",
        ]);
        for (const read of [
          `const { limit } = req.${part};`,
          `req["${part}"]`,
          `const { other, ${part} } = req;`,
        ]) {
          expect(RAW.test(read)).toBe(true);
        }
        expect(
          RAW.test(`const { ${part} } = pickValidated(schema)(req);`),
        ).toBe(false);
      });

      it("only the pipeline mounts the security middleware", () => {
        const offenders = sources()
          .filter(([file]) => file !== PIPELINE)
          .filter(([, text]) => /from\s+["'](helmet|cors)["']/.test(text))
          .map(([file]) => file);

        expect(offenders).toEqual([]);
      });
    });
  });

  // ADR-0057 (C3 residual 3): every limiter once carried its own handler and its own
  // `{status: 429, message}` body, and a ninth was added by copying the eighth. They
  // answer through one helper now, which calls sendError. These checks read source
  // text: an aliased import of the library or a renamed helper would get past them,
  // which is why the library may be imported in one file only.
  describe("rate limiters answer through the error envelope", () => {
    const SRC = path.resolve(__dirname, "../../src");
    const LIMITER_FILE = "shared/middleware/rate-limiter.ts";

    // One entry per `rateLimit(` call: the text from that call to the next one.
    const limiterCalls = (content: string): string[] =>
      content.split(/\brateLimit\(/).slice(1);
    const limitersWithoutSharedHandler = (content: string): number =>
      limiterCalls(content).filter(
        (call) =>
          !call.startsWith("{") ||
          !call.includes("...limitExceeded(") ||
          /\bhandler\s*:/.test(call) ||
          /\bmessage\s*:/.test(call),
      ).length;

    const NUMERIC_BODY_STATUS = /\bstatus:\s*[45]\d\d\b/;
    const numericStatusBodies = (files: Record<string, string>): string[] =>
      Object.entries(files)
        .filter(([, content]) => NUMERIC_BODY_STATUS.test(content))
        .map(([rel]) => rel);

    it("flags a limiter that does not answer through the shared helper", () => {
      const shared =
        'rateLimit({ max: 1, ...limitExceeded("Slow down.", () => "x") })';

      expect(limitersWithoutSharedHandler(shared)).toBe(0);
      expect(
        limitersWithoutSharedHandler(
          [
            shared,
            "rateLimit({ handler: (req, res) => res.status(429).json({}) })",
            'rateLimit({ message: "Slow down." })',
            "rateLimit(options)",
            'rateLimit({ ...limitExceeded("a", () => "x"), message: {} })',
            'rateLimit({ ...limitExceeded("a", () => "x"), handler: own })',
            shared,
          ].join("\n"),
        ),
      ).toBe(5);
    });

    it("every rateLimit() in src/ answers through limitExceeded", () => {
      const offenders = getAllSourceFiles(SRC)
        .map((file) => ({
          file: path.relative(SRC, file).split(path.sep).join("/"),
          missing: limitersWithoutSharedHandler(fs.readFileSync(file, "utf-8")),
        }))
        .filter(({ missing }) => missing !== 0);

      expect(offenders).toEqual([]);
      expect(
        limiterCalls(fs.readFileSync(path.join(SRC, LIMITER_FILE), "utf-8")),
        // 14: login and auth-session (api-tooling-residuals D-08),
        // change-email (credential-changes D-06), invite (#373 Y11), and
        // credential (ADR-0148).
      ).toHaveLength(14);
    });

    it("only rate-limiter.ts imports express-rate-limit", () => {
      const importers = getAllSourceFiles(SRC)
        .filter((file) =>
          /from\s+"express-rate-limit"/.test(fs.readFileSync(file, "utf-8")),
        )
        .map((file) => path.relative(SRC, file).split(path.sep).join("/"));

      expect(importers).toEqual([LIMITER_FILE]);
    });

    it("limitExceeded answers through sendError", () => {
      const content = fs.readFileSync(path.join(SRC, LIMITER_FILE), "utf-8");
      const helper = content.slice(
        content.indexOf("const limitExceeded ="),
        content.indexOf("const maybeCreateStore"),
      );

      expect(helper).toContain("sendError(res, options.statusCode, message)");
      expect(helper).not.toMatch(/\.json\(/);
    });

    // ADR-0063: a key read from the raw address lets an IPv6 client rotate
    // through its /64 for a fresh budget. Without a keyGenerator the library's
    // default is that raw address.
    const limitersKeyedOnRawIp = (content: string): number =>
      limiterCalls(content).filter((call) => {
        const start = call.search(/\bkeyGenerator\s*:/);
        if (start === -1) return true;
        const key = call.slice(start, call.indexOf("store:", start));
        return /\breq\.ip\b/.test(key.replaceAll("clientIpKey(req.ip)", ""));
      }).length;

    it("flags a limiter that keys on the raw address", () => {
      const keyed =
        "rateLimit({ keyGenerator: (req) => `x:${clientIpKey(req.ip)}`, store: s })";

      expect(limitersKeyedOnRawIp(keyed)).toBe(0);
      expect(
        limitersKeyedOnRawIp(
          [
            keyed,
            "rateLimit({ store: s, max: 1 })",
            'rateLimit({ keyGenerator: (req) => req.ip || "anonymous", store: s })',
            "rateLimit({ keyGenerator: (req) => `x:${req.ip}`, store: s })",
          ].join("\n"),
        ),
      ).toBe(3);
    });

    it("every limiter keys the address through clientIpKey", () => {
      const content = fs.readFileSync(path.join(SRC, LIMITER_FILE), "utf-8");

      expect(limitersKeyedOnRawIp(content)).toBe(0);
    });

    // log-redaction-coverage D-15 (ADR-0032): a store key names an email address
    // by its hash, as the lockout does; the address itself would sit in Redis for
    // the hour of the window.
    const limitersKeyedOnEmail = (content: string): number =>
      limiterCalls(content).filter((call) => {
        const start = call.search(/\bkeyGenerator\s*:/);
        if (start === -1) return false;
        const key = call.slice(start, call.indexOf("store:", start));
        return [...key.matchAll(/\$\{([^}]*)\}/g)].some(
          ([, expr]) => /email/i.test(expr) && !/^\s*hashEmail\(/.test(expr),
        );
      }).length;

    it("flags a limiter key that holds an email address", () => {
      const hashed =
        "rateLimit({ keyGenerator: (req) => `x:email:${hashEmail(email)}`, store: s })";

      expect(limitersKeyedOnEmail(hashed)).toBe(0);
      expect(
        limitersKeyedOnEmail(
          [
            hashed,
            "rateLimit({ keyGenerator: (req) => `x:email:${email}`, store: s })",
            "rateLimit({ keyGenerator: (req) => `x:${req.user.email}`, store: s })",
          ].join("\n"),
        ),
      ).toBe(2);
    });

    it("every limiter names an email address by its hash", () => {
      const content = fs.readFileSync(path.join(SRC, LIMITER_FILE), "utf-8");

      expect(limitersKeyedOnEmail(content)).toBe(0);
    });

    it("flags a numeric status written into a body", () => {
      expect(
        numericStatusBodies({
          "a.ts": 'message: { status: 429, message: "Slow down." }',
          "b.ts": 'res.status(429).json({ status: "fail" })',
          "c.ts": "{ status: 500 }",
        }),
      ).toEqual(["a.ts", "c.ts"]);
    });

    it("no file in src/ writes a numeric status into a body", () => {
      const files = Object.fromEntries(
        getAllSourceFiles(SRC).map((file) => [
          path.relative(SRC, file).split(path.sep).join("/"),
          fs.readFileSync(file, "utf-8"),
        ]),
      );
      expect(numericStatusBodies(files)).toEqual([]);
    });
  });

  // Kit register-rate-limiter, D-06 (audit R10). These limiters key on req.user,
  // which authMiddleware sets. Mounted ahead of it they found no user and counted
  // every request by IP. Reads source text, one entry per router call.
  describe("a limiter keyed by user runs after auth", () => {
    const USER_KEYED_LIMITER =
      /\b(?:userRateLimiter|credentialRateLimiter|switchOrgRateLimiter|analyticsRateLimiter|emailChangeRateLimiter|inviteRateLimiter)\b/;

    const routerCalls = (content: string): string[] =>
      content
        .split(/\brouter\.(?:get|post|put|patch|delete|all|use)\(/)
        .slice(1);
    const limitersAheadOfAuth = (content: string): string[] =>
      routerCalls(content).filter((call) => {
        const auth = call.search(/\bauthMiddleware\b/);
        const limiter = call.search(USER_KEYED_LIMITER);
        return auth !== -1 && limiter !== -1 && limiter < auth;
      });

    const routerFiles = (): string[] =>
      getAllSourceFiles(SRC_FEATURES).filter((file) =>
        /router\.ts$/.test(path.basename(file)),
      );

    it("flags a user-keyed limiter ahead of authMiddleware", () => {
      const sample = [
        'router.get("/a", userRateLimiter, authMiddleware, a);',
        'router.post("/b", authMiddleware, userRateLimiter, b);',
        'router.post("/c", switchOrgRateLimiter, authMiddleware, c);',
        'router.post("/d", userRateLimiter, d);',
        "router.use(authMiddleware);",
        'router.get("/e", analyticsRateLimiter, e);',
        'router.post("/f", credentialRateLimiter, authMiddleware, f);',
      ].join("\n");

      expect(limitersAheadOfAuth(sample)).toHaveLength(3);
    });

    it("finds none in src/features", () => {
      const files = routerFiles();
      const offenders = files
        .map((file) => ({
          file: path.relative(SRC_FEATURES, file).split(path.sep).join("/"),
          calls: limitersAheadOfAuth(fs.readFileSync(file, "utf-8")).length,
        }))
        .filter(({ calls }) => calls !== 0);

      expect(offenders).toEqual([]);
      expect(files.map((file) => path.basename(file))).toEqual(
        expect.arrayContaining(["organization.router.ts", "router.ts"]),
      );
    });

    // Kit api-tooling-residuals, D-08 (audit X26). On a route no authMiddleware
    // covers, a user-keyed limiter finds no user and counts by IP, in the bucket
    // the per-user routes share: /login, /logout and /refresh all did.
    const limitersWithoutAuth = (content: string): string[] =>
      /\brouter\.use\(\s*authMiddleware\b/.test(content)
        ? []
        : routerCalls(content).filter(
            (call) =>
              USER_KEYED_LIMITER.test(call) && !/\bauthMiddleware\b/.test(call),
          );

    it("flags a user-keyed limiter on a route no authMiddleware covers", () => {
      const open = [
        'router.post("/login", userRateLimiter, login);',
        'router.put("/profile", authMiddleware, userRateLimiter, update);',
        'router.post("/refresh", authSessionRateLimiter, refresh);',
      ].join("\n");
      const covered = ["router.use(authMiddleware);", open].join("\n");

      expect(limitersWithoutAuth(open)).toHaveLength(1);
      expect(limitersWithoutAuth(covered)).toHaveLength(0);
    });

    it("finds no user-keyed limiter without auth in src/features", () => {
      const offenders = routerFiles()
        .map((file) => ({
          file: path.relative(SRC_FEATURES, file).split(path.sep).join("/"),
          calls: limitersWithoutAuth(fs.readFileSync(file, "utf-8")).length,
        }))
        .filter(({ calls }) => calls !== 0);

      expect(offenders).toEqual([]);
    });

    // #311 (audit 2026-11-14, Y11; ADR-0101). An invite emails an address the
    // caller names, so it needs a verified address. requireVerifiedEmail reads
    // req.user: ahead of authMiddleware it would answer 401 to everyone.
    // Judged within one router call: a router that mounts either through
    // router.use() is not read here, and none does today.
    const verifiedAfterAuth = (call: string): boolean => {
      const auth = call.search(/\bauthMiddleware\b/);
      const verified = call.search(/\brequireVerifiedEmail\b/);
      return auth !== -1 && verified > auth;
    };

    it("tells requireVerifiedEmail after authMiddleware from one ahead of it", () => {
      expect(
        verifiedAfterAuth(
          '"/x", authMiddleware, userRateLimiter, requireVerifiedEmail, x);',
        ),
      ).toBe(true);
      expect(
        verifiedAfterAuth('"/x", requireVerifiedEmail, authMiddleware, x);'),
      ).toBe(false);
      expect(verifiedAfterAuth('"/x", authMiddleware, x);')).toBe(false);
    });

    it("the invite route requires a verified address, after authMiddleware", () => {
      const file = path.join(
        SRC_FEATURES,
        "shared/auth/infrastructure/http/organization.router.ts",
      );
      const invite = routerCalls(fs.readFileSync(file, "utf-8")).filter(
        (call) => call.trimStart().startsWith('"/:id/invites"'),
      );

      // The POST, the list and their methodNotAllowed. The POST is the one that mails.
      expect(invite).toHaveLength(3);
      expect(invite.filter(verifiedAfterAuth)).toEqual([
        expect.stringContaining("controller.createInvite"),
      ]);
    });

    it("finds no requireVerifiedEmail ahead of authMiddleware in src/features", () => {
      const offenders = routerFiles()
        .map((file) => ({
          file: path.relative(SRC_FEATURES, file).split(path.sep).join("/"),
          calls: routerCalls(fs.readFileSync(file, "utf-8")).filter(
            (call) =>
              /\brequireVerifiedEmail\b/.test(call) && !verifiedAfterAuth(call),
          ).length,
        }))
        .filter(({ calls }) => calls !== 0);

      expect(offenders).toEqual([]);
    });
  });

  // inner-layers-reach-infrastructure D-03 (X44): the reader took `.ts` only, so a `.mts`, `.js`
  // or `.cjs` file under src escaped every check in this file.
  describe("the source-file reader", () => {
    it("reads every extension ESLint lints under src, and no declaration file", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arch-reader-"));
      try {
        const names = ["a.ts", "b.tsx", "c.mts", "d.cts", "e.js", "f.jsx"];
        names.push("g.mjs", "h.cjs", "i.d.ts", "j.json", "k.md");
        fs.mkdirSync(path.join(dir, "nested"));
        for (const name of names) {
          fs.writeFileSync(path.join(dir, "nested", name), "");
        }
        const read = getAllSourceFiles(dir).map((file) => path.basename(file));
        expect(read.sort()).toEqual(names.slice(0, 8).sort());
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  // queue-failure-paths (audit 2026-10-20 X65): the server's start failure and the worker's
  // queue-off check exited without flushing, and the line saying why could be lost.
  describe("an entry point flushes its logs before it exits", () => {
    const SRC = path.resolve(__dirname, "../../src");
    for (const entry of ["server.ts", "worker.ts"]) {
      it(`${entry} awaits a flush of its logs before every process.exit`, () => {
        const lines = fs
          .readFileSync(path.join(SRC, entry), "utf-8")
          .split("\n");
        const unflushed = lines
          .map((line, i) => ({ line, i }))
          .filter(({ line }) => /\bprocess\.exit\(/.test(line))
          .filter(
            ({ i }) =>
              !lines.slice(Math.max(0, i - 3), i).some((before) =>
                // flushLogsAndReports sends the logs too (shutdown.test.ts).
                /await flushLogs(?:AndReports)?\(\)/.test(before),
              ),
          )
          .map(({ line, i }) => `${entry}:${i + 1}: ${line.trim()}`);
        expect(unflushed).toEqual([]);
      });
    }
  });

  // #313 (audit 2026-11-14 Y62): the worker started no error monitor. Both entry points start
  // Sentry through initSentry, so they share its settings and scrub hooks (ADR-0103).
  describe("Sentry is started in one place, by both entry points", () => {
    const SRC = path.resolve(__dirname, "../../src");
    const sources = (): [string, string][] => {
      const out: [string, string][] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (/\.(ts|js|mjs|cjs)$/.test(entry.name)) {
            out.push([
              path.relative(SRC, full).split(path.sep).join("/"),
              fs.readFileSync(full, "utf-8"),
            ]);
          }
        }
      };
      walk(SRC);
      return out;
    };

    it("nothing but utils/sentry-init.ts calls Sentry.init", () => {
      const callers = sources()
        .filter(([, text]) => /\bSentry\.init\(/.test(text))
        .map(([file]) => file);
      expect(callers).toEqual(["utils/sentry-init.ts"]);
    });

    for (const entry of ["server.ts", "worker.ts"]) {
      it(`${entry} calls initSentry`, () => {
        const text = fs.readFileSync(path.join(SRC, entry), "utf-8");
        expect(text).toMatch(/^initSentry\(/m);
      });
    }
  });

  // log-and-ci-leaks D-01 (audit 2026-10-20 X3): the logger masks a database error's quoted
  // values only when it is handed the error. A message passed as a string skipped it.
  describe("an error reaches the logger as the object", () => {
    const SRC = path.resolve(__dirname, "../../src");
    // Across line breaks: Prettier wraps a long one over three lines.
    const STRING_MESSAGE =
      /\b\w+:\s*(\w+)\s+instanceof Error\s*\?\s*\1\.message\b/;

    it("passes no error's message as a string anywhere under src", () => {
      const offenders = getAllSourceFiles(SRC)
        .filter((file) => STRING_MESSAGE.test(fs.readFileSync(file, "utf-8")))
        .map((file) => path.relative(SRC, file));
      expect(offenders).toEqual([]);
    });

    it("recognises the idiom it refuses, wrapped or not", () => {
      expect(
        STRING_MESSAGE.test(
          "error: error instanceof Error ? error.message : String(error),",
        ),
      ).toBe(true);
      expect(
        STRING_MESSAGE.test(
          "publishError:\n  publishError instanceof Error\n    ? publishError.message",
        ),
      ).toBe(true);
      expect(STRING_MESSAGE.test("error,")).toBe(false);
    });

    // #317 Y4: the rule above needs an object key before the idiom, so four sites
    // passed it: `const reason = e instanceof Error ? e.message : …`, and
    // `reason: err?.message` straight into a logger call.
    const ANY_STRING_MESSAGE =
      /\b(\w+)\s+instanceof Error\s*\?\s*\1\.message\b/;

    /**
     * Each logger call's argument text, read to its closing parenthesis. A
     * parenthesis inside a quoted string does not count (review M1): `"step 1)"`
     * closed the call early. A template literal is read as code, so what it
     * interpolates is seen.
     */
    const loggerCalls = (text: string): string[] => {
      const calls: string[] = [];
      for (const match of text.matchAll(
        /\blogger\.(?:debug|info|http|verbose|warn|error|log)\(/g,
      )) {
        let depth = 1;
        let end = match.index + match[0].length;
        while (depth > 0 && end < text.length) {
          const char = text[end];
          if (char === '"' || char === "'") {
            const close = text.indexOf(char, end + 1);
            end = close === -1 ? text.length : close + 1;
            continue;
          }
          if (char === "(") depth += 1;
          if (char === ")") depth -= 1;
          end += 1;
        }
        calls.push(text.slice(match.index, end));
      }
      return calls;
    };
    const carriesMessage = (call: string) =>
      /\.message\b/.test(call.replaceAll("loggableErrorMessage", ""));

    it("turns no error into its message by instanceof, whatever holds it", () => {
      const offenders = getAllSourceFiles(SRC)
        .filter((file) =>
          ANY_STRING_MESSAGE.test(fs.readFileSync(file, "utf-8")),
        )
        .map((file) => path.relative(SRC, file).split(path.sep).join("/"));
      expect(offenders).toEqual([]);
    });

    it("hands no logger call an error's message", () => {
      const offenders = getAllSourceFiles(SRC).flatMap((file) =>
        loggerCalls(fs.readFileSync(file, "utf-8"))
          .filter(carriesMessage)
          .map(() => path.relative(SRC, file)),
      );
      expect(offenders).toEqual([]);
    });

    // #317 Y3 (kit D-02): a line names a client only through logClient, never by
    // its raw address or its user agent (review M1: nothing guarded this).
    const namesClientRaw = (call: string) =>
      /\breq\.ip\b|\breq\.ips\b|\buserAgent\b|user-agent|x-forwarded-for|remoteAddress/i.test(
        call.replace(/logClient\([^)]*\)/g, ""),
      );

    it("names no client in a log line but through logClient", () => {
      const offenders = getAllSourceFiles(SRC).flatMap((file) =>
        loggerCalls(fs.readFileSync(file, "utf-8"))
          .filter(namesClientRaw)
          .map(() => path.relative(SRC, file)),
      );
      expect(offenders).toEqual([]);
    });

    it("recognises a raw client in a log line", () => {
      const raw = (code: string) => loggerCalls(code).filter(namesClientRaw);
      expect(raw("logger.warn(`limit hit for ${req.ip}`);")).toHaveLength(1);
      expect(
        raw('logger.warn("reuse", { ip: x, userAgent: result.userAgent });'),
      ).toHaveLength(1);
      expect(
        raw('logger.info("x", { ua: req.headers["user-agent"] });'),
      ).toHaveLength(1);
      expect(raw('logger.warn("limit hit", logClient(req.ip));')).toHaveLength(
        0,
      );
      // A parenthesis in a string no longer ends the call early.
      expect(
        raw('logger.warn("step 1) done", { client: req.ip });'),
      ).toHaveLength(1);
    });

    it("recognises both idioms, wrapped or not", () => {
      expect(
        ANY_STRING_MESSAGE.test(
          "const reason = error instanceof Error ? error.message : String(error);",
        ),
      ).toBe(true);
      expect(
        loggerCalls(
          'logger.warn("[RABBITMQ] Disconnected.", {\n  reason: err?.message,\n});',
        ).filter(carriesMessage),
      ).toHaveLength(1);
      expect(
        loggerCalls(
          "logger.error(`failed: ${loggableErrorMessage(error)}`, { error });",
        ).filter(carriesMessage),
      ).toHaveLength(0);
      // A variable named `message`, such as the email being sent, is not an
      // error's message.
      expect(
        loggerCalls(
          'logger.info("subject", { subject: message.subject });',
        ).filter(carriesMessage),
      ).toHaveLength(0);
    });
  });

  // dto-and-display-options-polish (audit T6): request DTO types outlived the move to
  // `req.validated` and sat unused through three audit runs.
  describe("every exported DTO type is used", () => {
    it("names no type in an http DTO file that nothing references", () => {
      const root = path.resolve(__dirname, "../..");
      // A JSDoc `@typedef Name` is not a use of Name.
      const code = (file: string) =>
        fs
          .readFileSync(file, "utf-8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/^\s*\/\/.*$/gm, "");
      const readers = [
        ...getAllSourceFiles(path.join(root, "src")),
        ...getAllSourceFiles(path.join(root, "__tests__")),
      ].map((file) => [file, code(file)] as const);
      const dtoFiles = getAllSourceFiles(SRC_FEATURES).filter((file) =>
        /\/infrastructure\/http\/[^/]*dto[^/]*\.ts$/.test(
          file.split(path.sep).join("/"),
        ),
      );

      const unused = dtoFiles.flatMap((file) => {
        const text = code(file);
        const names = [
          ...text.matchAll(/^export (?:type|interface) (\w+)/gm),
        ].map((match) => match[1]);
        // A type its own mappers return is in use: it names the response.
        const usedInFile = (name: string) =>
          (text.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length > 1;
        return names
          .filter(
            (name) =>
              !usedInFile(name) &&
              !readers.some(
                ([reader, content]) =>
                  reader !== file && new RegExp(`\\b${name}\\b`).test(content),
              ),
          )
          .map((name) => `${path.relative(root, file)}: ${name}`);
      });

      expect(dtoFiles.length).toBeGreaterThan(0);
      expect(unused).toEqual([]);
    });
  });

  // Kit single-token-signer, D-01 (register B-64). A second signer with no
  // pinned algorithm sat in src/utils for the contract seed. Every token is
  // signed and verified by JwtTokenProvider, which pins HS256 both ways.
  describe("one way to sign a token", () => {
    it("imports jsonwebtoken only in JwtTokenProvider", () => {
      const root = path.resolve(__dirname, "../..");
      const allowed = path.join(
        root,
        "src/features/shared/auth/infrastructure/providers/JwtTokenProvider.ts",
      );
      const importsJwt =
        /from\s+["']jsonwebtoken["']|require\(\s*["']jsonwebtoken["']\s*\)/;

      const offenders = ["src", "scripts"]
        .flatMap((dir) => getAllSourceFiles(path.join(root, dir)))
        .filter((file) => file !== allowed)
        .filter((file) => importsJwt.test(fs.readFileSync(file, "utf8")))
        .map((file) => path.relative(root, file));

      expect(fs.existsSync(allowed)).toBe(true);
      expect(offenders).toEqual([]);
    });
  });

  // architecture-dead-code D-02 (X47): src/app.ts imports index.ts, so a build
  // function there would let it rebuild a feature without its wiring (ADR-0056).
  describe("a feature's index.ts does not export its build function", () => {
    it("re-exports nothing from ./feature.js", () => {
      const indexes = getAllSourceFiles(SRC_FEATURES).filter(
        (file) => path.basename(file) === "index.ts",
      );
      const offenders = indexes
        .filter((file) =>
          /from\s+["']\.\/feature(?:\.js)?["']/.test(
            fs.readFileSync(file, "utf8"),
          ),
        )
        .map((file) => path.relative(SRC_FEATURES, file));

      expect(indexes.length).toBeGreaterThan(0);
      expect(offenders).toEqual([]);
    });
  });
});
