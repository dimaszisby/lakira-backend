// jest.setup.integration-env.ts
//
// Runs before an integration test file loads anything (`setupFiles`). Queue names follow the
// app's name, so the suites run under a name of their own: a worker running on the same
// broker, the Compose one for example, then never takes a test's message, and no test
// purges a queue that worker reads (#376). `loadEnv` never overrides a variable already
// set, so this wins over an APP_NAME in an env file.
//
// The package is read here and not through `src/config/app-name.ts`, which resolves the
// name once, as it loads.

import fs from "node:fs";
import path from "node:path";

const { name } = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "package.json"), "utf-8"),
) as { name: string };

process.env.APP_NAME = `${name.replace(/^@[^/]+\//, "").replace(/-backend$/, "")}-test`;
