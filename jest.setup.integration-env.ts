// jest.setup.integration-env.ts
//
// Runs before an integration test file loads anything (`setupFiles`). Queue names follow the
// app's name, so the suites run under a name of their own: a worker running on the same
// broker, the Compose one for example, then never takes a test's message, and no test
// purges a queue that worker reads (#376).
//
// The name is the one the app would take, with `-test` added. The env files come first, so
// an APP_NAME in one of them counts as it does for the app (#461 G20).

import { jest } from "@jest/globals";
import "./src/config/loadEnv.js";

// Apart from the suites' own modules: app-name.ts resolves the name once, as it loads, and
// they must load it with the name set here.
jest.isolateModules(() => {
  const { APP_SHORT_NAME } = jest.requireActual<
    typeof import("./src/config/app-name.js")
  >("./src/config/app-name.js");
  process.env.APP_NAME = `${APP_SHORT_NAME}-test`;
});
