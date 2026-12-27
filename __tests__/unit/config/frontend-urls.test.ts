import { jest } from "@jest/globals";
import {
  EMAILED_LINKS,
  isLoopbackUrl,
  warnWhenEmailedLinksAreLocal,
} from "@/config/frontend-urls.js";
import { loadEnvOrExit } from "@/config/envManager.js";
import { withTestEnv } from "../../helpers/env-test-utils.js";

// Kit credential-changes, D-07 and D-10.
describe("isLoopbackUrl", () => {
  it.each([
    "http://localhost:3000/confirm-email-change",
    "http://LOCALHOST/x",
    "https://app.localhost/x",
    "http://127.0.0.1:3000/x",
    "http://127.10.0.2/x",
    "http://[::1]:3000/x",
  ])("is true for %s", (url) => {
    expect(isLoopbackUrl(url)).toBe(true);
  });

  it.each([
    "https://app.example.com/confirm-email-change",
    "https://localhost.example.com/x",
    "http://10.0.0.1/x",
    "not a url",
  ])("is false for %s", (url) => {
    expect(isLoopbackUrl(url)).toBe(false);
  });
});

describe("warnWhenEmailedLinksAreLocal", () => {
  const REAL = {
    FRONTEND_VERIFY_URL: "https://staging.example.com/verify-email",
    FRONTEND_RESET_URL: "https://staging.example.com/reset-password",
    FRONTEND_INVITE_URL: "https://staging.example.com/invites/accept",
    FRONTEND_EMAIL_CHANGE_URL:
      "https://staging.example.com/confirm-email-change",
  };
  const LOCAL = {
    FRONTEND_VERIFY_URL: "http://localhost:3000/verify-email",
    FRONTEND_RESET_URL: "http://localhost:3000/reset-password",
    FRONTEND_INVITE_URL: "http://localhost:3000/invites/accept",
    FRONTEND_EMAIL_CHANGE_URL: "http://localhost:3000/confirm-email-change",
  };

  /** What it says for these settings. */
  const warnings = (nodeEnv: string, links: typeof REAL): string[] => {
    const warn = jest.fn<(message: string) => void>();
    warnWhenEmailedLinksAreLocal({ NODE_ENV: nodeEnv, ...links }, warn);
    return warn.mock.calls.map(([message]) => message);
  };

  it.each(Object.entries(LOCAL))(
    "warns in staging when only %s is local, naming it and not the URL",
    (name, url) => {
      const said = warnings("staging", { ...REAL, [name]: url });

      expect(said).toEqual([
        expect.stringContaining(`[CONFIG] ${name} points at this machine`),
      ]);
      expect(said[0]).not.toContain("localhost:3000");
    },
  );

  it("warns once for each when all are local", () => {
    expect(
      warnings("staging", LOCAL).map((message) => message.split(" ")[1]),
    ).toEqual(Object.keys(LOCAL));
  });

  it("stays quiet in staging on a real host", () => {
    expect(warnings("staging", REAL)).toEqual([]);
  });

  it.each(["development", "test", "production"])(
    "stays quiet in %s",
    (nodeEnv) => {
      expect(warnings(nodeEnv, LOCAL)).toEqual([]);
    },
  );
});

// #530: three settings went unchecked because the check named one of them.
it("covers every FRONTEND_*_URL setting the app reads", async () => {
  const settings = await withTestEnv(() => Object.keys(loadEnvOrExit()));

  expect(
    settings.filter((name) => /^FRONTEND_\w+_URL$/.test(name)).sort(),
  ).toEqual(Object.keys(EMAILED_LINKS).sort());
});
