import { APP_SHORT_NAME } from "@/config/app-name.js";
import {
  EXCHANGES,
  QUEUES,
} from "@/shared/application/messaging/job-routes.js";

/**
 * #376 (the rest of #252): the suites declared and consumed the names a local worker uses,
 * so a Compose `worker` on the same broker could take a test's message and look it up in
 * the development database. `jest.setup.integration-env.ts` gives them an app name, and so
 * queue names, of their own: the app's, with `-test` added.
 */
describe("the integration suites' queues", () => {
  it("share no name with a worker running on the same broker", () => {
    const workerPrefix = `${APP_SHORT_NAME.replace(/-test$/, "")}.`;
    const names = [...Object.values(QUEUES), ...Object.values(EXCHANGES)];

    expect(names.filter((name) => name.startsWith(workerPrefix))).toEqual([]);
  });
});
