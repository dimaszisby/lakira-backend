import { readPackageName, resolveAppName } from "@/config/app-name.js";
import {
  EXCHANGES,
  QUEUES,
} from "@/shared/application/messaging/job-routes.js";

/**
 * #376 (the rest of #252): the suites declared and consumed the names a local worker uses,
 * so a Compose `worker` on the same broker could take a test's message and look it up in
 * the development database. `jest.setup.integration-env.ts` gives them an app name, and so
 * queue names, of their own.
 */
describe("the integration suites' queues", () => {
  it("share no name with a worker running on the same broker", () => {
    const workerPrefix = `${resolveAppName(undefined, () => readPackageName()).replace(/-backend$/, "")}.`;
    const names = [...Object.values(QUEUES), ...Object.values(EXCHANGES)];

    expect(names.filter((name) => name.startsWith(workerPrefix))).toEqual([]);
  });
});
