// jest.config.mjs
import { featureAliases } from "./scripts/feature-aliases.mjs";
import { jestWorkers } from "./scripts/jest-workers.mjs";

// The features' short aliases, from tsconfig.json (#391 Q46).
const featureMapper = Object.fromEntries(
  featureAliases().flatMap(({ alias, dir }) => [
    [`^${alias}$`, `<rootDir>/src/${dir}/index.ts`],
    [`^${alias}/(.*)\\.js$`, `<rootDir>/src/${dir}/$1.ts`],
    [`^${alias}/(.*)$`, `<rootDir>/src/${dir}/$1`],
  ]),
);

const projectBase = {
  preset: "ts-jest/presets/default-esm",
  testEnvironment: "node",
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
    // Ahead of the generic @/ below: Jest takes the first pattern that matches.
    ...featureMapper,
    "^@/(.*)\\.js$": "<rootDir>/src/$1.ts",
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  transform: {
    "^.+\\.ts$": [
      "ts-jest",
      {
        useESM: true,
        // tsconfig.json emitting CommonJS: see tsconfig.jest.json (#372).
        tsconfig: "<rootDir>/tsconfig.jest.json",
      },
    ],
  },
  extensionsToTreatAsEsm: [".ts"],
};

const summaryReporter = [
  "jest-summary-reporter",
  {
    failuresOnly: false,
    showPassed: false,
  },
];

const junitReporter = [
  "jest-junit",
  {
    outputDirectory: "<rootDir>/coverage/junit",
    outputName: process.env.JEST_JUNIT_OUTPUT_NAME ?? "junit.xml",
    ancestorSeparator: " > ",
    classNameTemplate: "{filepath}",
    titleTemplate: "{classname} {title}",
  },
];

// Jest reads coverageThreshold only from the root; inside a project it is ignored, and both
// coverage runs exited 0 whatever the coverage (register row B-69). The two projects run as
// separate commands with different thresholds, so the root picks one by JEST_COVERAGE_PROJECT,
// which test:unit:coverage and test:integration:coverage set. Unset, no threshold applies, so an
// ad hoc coverage run of one file still runs (coverage-thresholds-enforced D-01).
const COVERAGE_THRESHOLDS = {
  unit: { statements: 60, branches: 40, functions: 55, lines: 60 },
  integration: { statements: 70, branches: 45, functions: 70, lines: 70 },
};

/** @param {string | undefined} project */
const coverageThreshold = (project) => {
  if (project === undefined) return undefined;
  if (project !== "unit" && project !== "integration") {
    throw new Error(
      `JEST_COVERAGE_PROJECT must be "unit" or "integration", got "${project}"`,
    );
  }
  return { global: COVERAGE_THRESHOLDS[project] };
};

export default {
  // By CPUs and memory (#426). A flag wins: the integration and e2e scripts pass --runInBand,
  // since each shares one database.
  maxWorkers: jestWorkers(),
  // A worker whose heap passes this after a test file finishes is restarted before the next.
  // Workers once held about 1.4 GB each, while ts-jest type-checked in every one, and a 6 GB
  // Docker VM killed them; transpiled, the largest heap measured was 556 MB (#372). This is the
  // backstop for a test that leaks, not the fix. Only test:unit and test:unit:coverage set it:
  // with any limit set, Jest no longer runs a handful of fast tests in its own process, so a
  // single-file run would start a worker.
  workerIdleMemoryLimit: process.env.JEST_WORKER_IDLE_MEMORY_LIMIT,
  coverageThreshold: coverageThreshold(process.env.JEST_COVERAGE_PROJECT),
  collectCoverageFrom: [
    "<rootDir>/src/**/*.{ts,tsx}",
    "!<rootDir>/src/main.ts",
    "!<rootDir>/src/server.ts",
    "!<rootDir>/**/index.ts",
    "!<rootDir>/src/infrastructure/db/migrations/**",
    "!<rootDir>/src/tests/**",
  ],
  coverageDirectory: "<rootDir>/coverage/jest",
  reporters: ["default", summaryReporter, junitReporter],
  projects: [
    {
      ...projectBase,
      displayName: "unit",
      testMatch: ["<rootDir>/__tests__/unit/**/*.test.ts"],
      setupFilesAfterEnv: ["<rootDir>/jest.setup.unit.ts"],
    },
    {
      ...projectBase,
      displayName: "integration",
      testMatch: ["<rootDir>/__tests__/integration/**/*.test.ts"],
      setupFiles: ["<rootDir>/jest.setup.integration-env.ts"],
      setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
    },
    {
      ...projectBase,
      displayName: "e2e",
      testMatch: ["<rootDir>/__tests__/e2e/**/*.test.ts"],
      setupFilesAfterEnv: ["<rootDir>/jest.setup.e2e.ts"],
      testTimeout: 30_000,
    },
  ],
};
