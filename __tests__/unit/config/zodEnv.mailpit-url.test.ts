import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { withTestEnv } from "../../helpers/env-test-utils.js";
import { getEnv } from "@/config/envManager.js";

/**
 * #435 J5. `fetch` refuses an address that holds a login, and its error quotes the address
 * whole, so every email failed and wrote the login to the log. Startup refuses it instead,
 * naming the variable only.
 */
const load = (MAILPIT_URL: string, NODE_ENV = "development") =>
  withTestEnv(() => getEnv("MAILPIT_URL"), {
    overrides: { NODE_ENV, EMAIL_PROVIDER: "mailpit", MAILPIT_URL },
  });

describe("MAILPIT_URL", () => {
  let printed: string[];
  let spy: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    printed = [];
    spy = jest.spyOn(console, "error").mockImplementation((...args) => {
      printed.push(args.map(String).join(" "));
    });
  });

  afterEach(() => {
    spy.mockRestore();
  });

  it.each(["http://localhost:8025", "https://mail.internal.example/inbox"])(
    "accepts %s",
    async (url) => {
      await expect(load(url)).resolves.toBe(url);
    },
  );

  it.each([
    ["a user and a password", "http://svc_user:S3cretPw@mail.example:8025"],
    ["a user alone", "http://svc_user@mail.example:8025"],
    ["a password alone", "http://:S3cretPw@mail.example:8025"],
  ])("refuses %s, and prints neither", async (_what, url) => {
    const error = await load(url).then(
      () => null,
      (reason: unknown) => reason as Error & { issues?: unknown },
    );

    expect(error).toMatchObject({
      issues: [
        expect.objectContaining({
          path: ["MAILPIT_URL"],
          message: expect.stringContaining("MAILPIT_URL"),
        }),
      ],
    });
    const everything = [
      error?.message,
      error?.stack,
      JSON.stringify(error),
      ...printed,
    ].join("\n");
    expect(printed.some((line) => line.includes("[ENV_ERROR]"))).toBe(true);
    expect(everything).not.toMatch(/svc_user|S3cretPw/);
  });
});
