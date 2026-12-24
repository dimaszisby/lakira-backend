import { describe, it, expect } from "@jest/globals";
import { withTestEnv } from "../../helpers/env-test-utils.js";
import { getEnv } from "@/config/envManager.js";

/**
 * #468, ADR-0130. `REFRESH_TOKEN_TTL_DAYS` is how long a session may go unused and
 * `SESSION_MAX_DAYS` how long it may last in total. A total below the unused limit would
 * leave that limit meaning nothing, so startup refuses it.
 *
 * `withTestEnv` parses the environment before it calls the callback, so a refusal rejects
 * the whole call. Both are unset first: a developer's own `.env` may hold either.
 */
const limitsWith = (overrides: Record<string, string>) =>
  withTestEnv(
    () => [getEnv("REFRESH_TOKEN_TTL_DAYS"), getEnv("SESSION_MAX_DAYS")],
    {
      overrides: {
        REFRESH_TOKEN_TTL_DAYS: undefined,
        SESSION_MAX_DAYS: undefined,
        ...overrides,
      },
    },
  );

describe("REFRESH_TOKEN_TTL_DAYS and SESSION_MAX_DAYS (#468, ADR-0130)", () => {
  it("default to 14 days unused and 30 in total", async () => {
    await expect(limitsWith({})).resolves.toEqual([14, 30]);
  });

  it("accept a total equal to the unused limit", async () => {
    await expect(
      limitsWith({ REFRESH_TOKEN_TTL_DAYS: "7", SESSION_MAX_DAYS: "7" }),
    ).resolves.toEqual([7, 7]);
  });

  it.each([
    ["zero", "0"],
    ["a negative number", "-1"],
    ["a fraction", "2.5"],
    ["text", "30days"],
    ["an empty value", ""],
  ])("refuse a SESSION_MAX_DAYS of %s", async (_label, value) => {
    await expect(limitsWith({ SESSION_MAX_DAYS: value })).rejects.toMatchObject(
      {
        issues: expect.arrayContaining([
          expect.objectContaining({ path: ["SESSION_MAX_DAYS"] }),
        ]),
      },
    );
  });

  it.each([
    ["set below the default unused limit", { SESSION_MAX_DAYS: "10" }, 10, 14],
    [
      "passed by an unused limit set above it",
      { REFRESH_TOKEN_TTL_DAYS: "60" },
      30,
      60,
    ],
  ])("refuse a total %s, naming both", async (_label, set, total, unused) => {
    await expect(limitsWith(set)).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ["SESSION_MAX_DAYS"],
          message: expect.stringContaining(
            `SESSION_MAX_DAYS (${total}) cannot be less than REFRESH_TOKEN_TTL_DAYS (${unused})`,
          ),
        }),
      ]),
    });
  });
});
