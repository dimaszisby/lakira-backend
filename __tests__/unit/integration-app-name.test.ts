import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { withTestEnv } from "../helpers/env-test-utils.js";

const dirs: string[] = [];

/**
 * The app's name in an integration suite, for a project whose folder holds this package
 * and this `.env.test`: what `jest.setup.integration-env.ts` leaves the app to read.
 */
const suiteName = async ({
  packageName,
  shell,
  envTest,
}: {
  packageName: string;
  shell?: string;
  envTest?: string;
}): Promise<string> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "integration-app-name-"));
  dirs.push(dir);
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: packageName }),
  );
  if (envTest !== undefined) {
    fs.writeFileSync(path.join(dir, ".env.test"), `APP_NAME=${envTest}\n`);
  }

  let name = "";
  await withTestEnv(
    async () => {
      jest.spyOn(process, "cwd").mockReturnValue(dir);
      jest.resetModules();
      await import("../../jest.setup.integration-env.js");
      ({ APP_NAME: name } = await import("@/config/app-name.js"));
    },
    { overrides: { APP_NAME: shell } },
  );
  return name;
};

// #461 G20: the setup built the name from the package alone, by rules of its own. A fork
// whose package is `my_app` sets APP_NAME, as the app tells it to, and every integration
// suite still failed as it loaded, on a name it had not chosen.
describe("the integration suites' app name", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ["lakira-backend", "lakira-test"],
    ["my-app", "my-app-test"],
    ["@acme/my-app-backend", "my-app-test"],
  ])("follows the package %s: %s", async (packageName, expected) => {
    expect(await suiteName({ packageName })).toBe(expected);
  });

  it("follows an APP_NAME set in the shell", async () => {
    expect(await suiteName({ packageName: "my_app", shell: "my-app" })).toBe(
      "my-app-test",
    );
  });

  it("follows an APP_NAME set in .env.test", async () => {
    expect(await suiteName({ packageName: "my_app", envTest: "my-app" })).toBe(
      "my-app-test",
    );
  });

  it("names the package when that is what is wrong", async () => {
    await expect(suiteName({ packageName: "my_app" })).rejects.toThrow(
      'The package name "my_app" gives the app name "my_app", which is not a valid app name.',
    );
  });
});
