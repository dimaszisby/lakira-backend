import { execFileSync } from "child_process";
import { ROOT, expectCases } from "../helpers/eslint-boundary-cases.js";
import {
  BOUNDARY_RULES,
  type BoundaryRule,
} from "../helpers/eslint-boundary-rule-names.js";

/**
 * #424 K41, ADR-0139. The cases in the files beside this one asked only whether an import was
 * refused. Behind an inner layer's allowlist most are refused twice, so three rules could be
 * deleted and every case still passed. Here each kind of file has its rules listed by name, and
 * each rule is seen to refuse an import itself. It fails on a rule taken out of a block, on a
 * new rule with no import to prove it, and on a new block with no file here.
 *
 * One child process for all of it: a CLI run per file would add a minute (ADR-0094).
 */
const SPECS: Record<BoundaryRule, string> = {
  legacyServices: "../services/metric.js",
  legacyRoutes: "../routes/metric.js",
  legacyControllers: "../controllers/metric.js",
  canonicalPath: "@/shared/./utils/list-cursor.js",
  removedAlias: "@utils/logger.js",
  featureInternals: "@/features/metric/domain/entities/Metric.js",
  siblingRoot: "@/features/metric/feature.js",
  featureDoor: "@/features/metric/domain/entities/Metric.js",
  innerHttpError: "@/utils/AppError.js",
  persistenceHttpError: "@/utils/AppError.js",
  persistenceHttpAdapter: "../../http/metric-log-dto.js",
  applicationOrm: "@/infrastructure/db/models.js",
  innerInfrastructure: "@/shared/infrastructure/queue/topology.js",
  domainApplication: "@/shared/application/ports/MessageQueuePort.js",
  domainList: "zod",
  applicationList: "zod",
  leafList: "express",
};

const LEGACY: BoundaryRule[] = [
  "legacyServices",
  "legacyRoutes",
  "legacyControllers",
];
const BASE: BoundaryRule[] = [...LEGACY, "canonicalPath", "removedAlias"];
const FEATURE: BoundaryRule[] = [...BASE, "featureInternals", "siblingRoot"];
const DOMAIN: BoundaryRule[] = [
  "innerHttpError",
  "domainApplication",
  "innerInfrastructure",
  "domainList",
];
const LEAF: BoundaryRule[] = [...BASE, "featureDoor", "leafList"];
const LOG = "src/features/public/metric-log";

const FILES: Record<string, BoundaryRule[]> = {
  "scripts/generate-openapi.ts": LEGACY,
  "src/server.ts": [...BASE, "featureDoor"],
  "src/app.ts": [...BASE, "featureDoor"],
  "src/composition/features.ts": [...BASE, "featureDoor"],
  "src/infrastructure/db/models.ts": [...BASE, "featureDoor"],
  "src/lib/openapi/openapi-schemas.ts": [...BASE, "featureDoor"],
  [`${LOG}/infrastructure/http/controller.ts`]: FEATURE,
  [`${LOG}/infrastructure/persistence/repositories/MetricLogRepositorySequelize.ts`]:
    [...FEATURE, "persistenceHttpError", "persistenceHttpAdapter"],
  // example-domain:start
  // One of the frozen files that import another feature's models.
  "src/features/public/metric/infrastructure/persistence/models/metric.sequelize.ts":
    [...FEATURE, "persistenceHttpError", "persistenceHttpAdapter"],
  // example-domain:end
  [`${LOG}/domain/entities/MetricLog.ts`]: [...FEATURE, ...DOMAIN],
  "src/features/public/metric-category/contract.ts": [...FEATURE, ...DOMAIN],
  [`${LOG}/application/use-cases/CreateMetricLog.ts`]: [
    ...FEATURE,
    "applicationOrm",
    "innerHttpError",
    "innerInfrastructure",
    "applicationList",
  ],
  "src/shared/application/ports/MessageQueuePort.ts": [
    ...BASE,
    "featureDoor",
    "innerHttpError",
    "innerInfrastructure",
    "applicationList",
  ],
  "src/shared/domain/errors/DomainError.ts": [
    ...BASE,
    "featureDoor",
    ...DOMAIN,
  ],
  "src/types/domain/user.domain.ts": [...BASE, "featureDoor", ...DOMAIN],
  "src/shared/constants/metric-constraints.ts": [
    ...BASE,
    "featureDoor",
    ...DOMAIN,
  ],
  "src/shared/utils/text-validation.ts": LEAF,
  "src/shared/cache/keys.ts": LEAF,
  "src/constants/zod/zod-messages.ts": LEAF,
  "src/utils/date-io.ts": LEAF,
  "src/utils/logger.ts": LEAF,
  "src/utils/client-ip.ts": LEAF,
  "src/config/envManager.ts": LEAF,
  "src/config/app-name.ts": LEAF,
};

type Inspection = {
  /** For each file, the patterns that apply to it, and the messages each import drew. */
  files: Record<
    string,
    { patterns: { message: string }[]; drawn: Record<string, string[]> }
  >;
  /** The patterns of every block that sets no-restricted-imports. */
  blocks: { message: string }[][];
};

const INSPECT = `
import { ESLint } from "eslint";
import { pathToFileURL } from "node:url";
import { text } from "node:stream/consumers";
const { files, specs } = JSON.parse(await text(process.stdin));
const config = (await import(pathToFileURL("eslint.config.mjs").href)).default;
const patternsOf = (rules) => rules?.["no-restricted-imports"]?.[1]?.patterns;
const eslint = new ESLint({
  overrideConfig: {
    languageOptions: { parserOptions: { project: false } },
    rules: {
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-misused-promises": "off",
    },
  },
});
const source = specs.map((spec) => 'import "' + spec + '";').join("\\n") + "\\n";
const out = {};
for (const file of files) {
  const { rules } = await eslint.calculateConfigForFile(file);
  const [{ messages }] = await eslint.lintText(source, { filePath: file });
  out[file] = {
    patterns: patternsOf(rules),
    drawn: Object.fromEntries(specs.map((spec, i) => [
      spec,
      messages
        .filter((m) => m.ruleId === "no-restricted-imports" && m.line === i + 1)
        .map((m) => m.message),
    ])),
  };
}
const blocks = config.map((block) => patternsOf(block.rules)).filter(Boolean);
process.stdout.write(JSON.stringify({ files: out, blocks }));
`;

describe("each boundary rule refuses an import itself (#424 K41)", () => {
  let inspected: Inspection;

  beforeAll(() => {
    inspected = JSON.parse(
      execFileSync(
        process.execPath,
        ["--input-type=module", "--eval", INSPECT],
        {
          cwd: ROOT,
          encoding: "utf-8",
          input: JSON.stringify({
            files: Object.keys(FILES),
            specs: [...new Set(Object.values(SPECS))],
          }),
        },
      ),
    ) as Inspection;
  }, 120_000);

  const nameOf = (message: string) =>
    Object.entries(BOUNDARY_RULES)
      .filter(([, words]) => message.includes(words))
      .map(([name]) => name)
      .join(" and ") || `a rule with no name here: ${message}`;

  it.each(Object.entries(FILES))("%s", (file, rules) => {
    const { patterns, drawn } = inspected.files[file];

    expect(patterns.map(({ message }) => nameOf(message)).sort()).toEqual(
      [...rules].sort(),
    );
    const silent = rules.filter(
      (rule) =>
        !drawn[SPECS[rule]].some((message) =>
          message.includes(BOUNDARY_RULES[rule]),
        ),
    );
    expect(silent).toEqual([]);
  });

  it("has a file here for every block that sets the rule", () => {
    const covered = Object.values(inspected.files).map(({ patterns }) =>
      JSON.stringify(patterns),
    );
    const uncovered = inspected.blocks.filter(
      (patterns) => !covered.includes(JSON.stringify(patterns)),
    );
    expect(uncovered).toEqual([]);
  });

  // ADR-0139: what an inner layer may import is held to a list too, or it would bring in
  // whatever it imports itself.
  it("holds the files on the inner layers' lists to what they import today", () => {
    expectCases("src/utils/logger.ts", [
      { spec: "winston", rejected: false },
      // The API package only: an SDK would be loaded with telemetry off (ADR-0149).
      { spec: "@opentelemetry/api", rejected: false },
      { spec: "@opentelemetry/sdk-trace", rejected: true },
      { spec: "../config/sensitive-keys.js", rejected: false },
      { spec: "@/shared/middleware/request-id.js", rejected: false },
      { spec: "@/utils/redis-client.js", rejected: true, rule: "leafList" },
      { spec: "./redis-client.js", rejected: true },
      { spec: "@/shared/middleware/error.js", rejected: true },
    ]);
    expectCases("src/config/envManager.ts", [
      { spec: "zod", rejected: false },
      { spec: "./zodEnv.js", rejected: false },
      { spec: "./db.js", rejected: true },
      { spec: "@/config/db.js", rejected: true, rule: "leafList" },
    ]);
    // One with no list of its own takes the domain's.
    expectCases("src/utils/date-io.ts", [
      { spec: "@/shared/domain/errors/DomainError.js", rejected: false },
      { spec: "@/utils/logger.js", rejected: true, rule: "leafList" },
      { spec: "./logger.js", rejected: true },
    ]);
  }, 60_000);

  // #424 K46, ADR-0139.
  it("keeps persistence out of the HTTP adapter, however it is spelled", () => {
    for (const file of [
      `${LOG}/infrastructure/persistence/repositories/MetricLogRepositorySequelize.ts`,
      `${LOG}/infrastructure/persistence/models/metric-log.sequelize.ts`,
    ]) {
      expectCases(file, [
        ...[
          "../../http/dto.js",
          "../../http/schema.zod",
          "../../http",
          "@/features/metric-log/infrastructure/http/dto.js",
          "@/features/public/metric-log/infrastructure/http/dto.js",
        ].map((spec) => ({
          spec,
          rejected: true,
          rule: "persistenceHttpAdapter" as const,
        })),
        { spec: "../../metric-log-cursor.js", rejected: false },
        { spec: "../../http-status.js", rejected: false },
        { spec: "http", rejected: false },
        { spec: "node:http", rejected: false },
      ]);
    }
    expectCases(`${LOG}/infrastructure/http/schema.zod.ts`, [
      { spec: "./dto.js", rejected: false },
      { spec: "../http/dto.js", rejected: false },
      { spec: "../metric-log-cursor.js", rejected: false },
    ]);
  }, 60_000);
});
