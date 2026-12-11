import { zEmail, zNewPassword, zPassword } from "@/constants/zod/zod-rules.js";
import { zod3Messages } from "@/shared/utils/zod3-messages.js";
import {
  EMAIL_RULE,
  NEW_PASSWORD_RULE,
  passwordBytes,
} from "@/shared/constants/credential-rules.js";

/**
 * #317 Y10 (kit D-04, ADR-0111): an email is at most 254 characters, and a new
 * password at most 72 bytes in UTF-8, bcrypt's limit. Login's password is not
 * capped.
 */
const issues = (rule: typeof zEmail | typeof zPassword, value: unknown) => {
  const result = rule.safeParse(value, { error: zod3Messages });
  return result.success ? [] : result.error.issues.map((i) => i.message);
};

const emailOf = (length: number) => {
  const domain = "@example.com";
  return `${"a".repeat(length - domain.length)}${domain}`;
};

describe("credential rules", () => {
  it("accepts an email of 254 characters and refuses one of 255", () => {
    expect(issues(zEmail, emailOf(EMAIL_RULE.max))).toEqual([]);
    expect(issues(zEmail, emailOf(EMAIL_RULE.max + 1))).toContain(
      EMAIL_RULE.messages.max,
    );
  });

  it("counts a password in UTF-8 bytes, as bcrypt does", () => {
    expect(passwordBytes("abc")).toBe(3);
    expect(passwordBytes("€")).toBe(3);
    expect(passwordBytes("😀")).toBe(4);
  });

  it.each([
    ["72 ASCII bytes", "a".repeat(72)],
    ["24 three-byte characters", "€".repeat(24)],
  ])("accepts a new password of %s", (_label, value) => {
    expect(issues(zNewPassword, value)).toEqual([]);
  });

  it.each([
    ["73 ASCII bytes", "a".repeat(73)],
    ["25 three-byte characters", "€".repeat(25)],
    ["19 four-byte characters", "😀".repeat(19)],
  ])("refuses a new password of %s", (_label, value) => {
    expect(issues(zNewPassword, value)).toEqual([
      NEW_PASSWORD_RULE.messages.maxBytes,
    ]);
  });

  it("keeps the new password's minimum", () => {
    expect(issues(zNewPassword, "abc")).toEqual([
      "Password must be at least 6 characters",
    ]);
  });

  it("leaves login's password uncapped", () => {
    expect(issues(zPassword, "a".repeat(300))).toEqual([]);
  });
});
