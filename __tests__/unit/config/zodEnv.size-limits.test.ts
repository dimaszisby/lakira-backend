import { describe, it, expect } from "@jest/globals";
import { withTestEnv } from "../../helpers/env-test-utils.js";
import { getEnv } from "@/config/envManager.js";

/**
 * #510, finding SEC-20261226-008. Neither setting had an upper limit, and each read part of a
 * value it did not understand: `15m` was a token of 15 seconds, and `1m` a body of one byte.
 *
 * `withTestEnv` parses the environment before it calls the callback, so a refusal rejects the
 * whole call. Both are unset first: a developer's own `.env` may hold either.
 */
const read = <K extends "ACCESS_TOKEN_TTL_SEC" | "REQUEST_BODY_LIMIT">(
  name: K,
  value?: string,
) => withTestEnv(() => getEnv(name), { overrides: { [name]: value } });

const refusalFor = (name: string) => ({
  issues: expect.arrayContaining([expect.objectContaining({ path: [name] })]),
});

describe("ACCESS_TOKEN_TTL_SEC (#510)", () => {
  it.each([
    ["unset", undefined, 900],
    ["one second", "1", 1],
    ["one hour, the most", "3600", 3600],
    ["a value with spaces around it", " 600 ", 600],
  ])("accepts %s", async (_label, value, seconds) => {
    await expect(read("ACCESS_TOKEN_TTL_SEC", value)).resolves.toBe(seconds);
  });

  it.each([
    ["a second over an hour", "3601"],
    ["milliseconds", "900000"],
    ["a unit", "15m"],
    ["zero", "0"],
    ["a negative number", "-1"],
    ["a fraction", "1.5"],
    ["an empty value", ""],
  ])("refuses %s", async (_label, value) => {
    await expect(read("ACCESS_TOKEN_TTL_SEC", value)).rejects.toMatchObject(
      refusalFor("ACCESS_TOKEN_TTL_SEC"),
    );
  });
});

describe("REQUEST_BODY_LIMIT (#510)", () => {
  it.each([
    ["unset", undefined, "1mb"],
    ["kilobytes", "500kb", "500kb"],
    ["capitals", "2MB", "2MB"],
    ["a fraction of a megabyte", "1.5mb", "1.5mb"],
    ["bytes", "1048576", "1048576"],
    ["ten megabytes, the most", "10mb", "10mb"],
    ["ten megabytes in bytes", "10485760", "10485760"],
    ["a value with spaces around it", " 1mb ", "1mb"],
  ])("accepts %s", async (_label, value, limit) => {
    await expect(read("REQUEST_BODY_LIMIT", value)).resolves.toBe(limit);
  });

  it.each([
    ["over ten megabytes", "11mb"],
    ["one byte over ten megabytes", "10485761"],
    ["a gigabyte", "1gb"],
    ["a unit the parser does not know", "1m"],
    ["a unit in words", "1 megabyte"],
    ["zero", "0"],
    ["a negative number", "-1"],
    ["a fraction of a byte", "1.5"],
    ["text", "unlimited"],
    ["an empty value", ""],
  ])("refuses %s", async (_label, value) => {
    await expect(read("REQUEST_BODY_LIMIT", value)).rejects.toMatchObject(
      refusalFor("REQUEST_BODY_LIMIT"),
    );
  });
});
