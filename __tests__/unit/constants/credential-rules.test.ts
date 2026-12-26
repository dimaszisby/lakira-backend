import { Sequelize } from "sequelize";
import { initUser } from "@/features/shared/auth/infrastructure/persistence/models/user.sequelize.js";
import {
  zEmail,
  zNewPassword,
  zPassword,
  zPasswordConfirmation,
} from "@/constants/zod/zod-rules.js";
import { zod3Messages } from "@/shared/utils/zod3-messages.js";
import {
  EMAIL_RULE,
  NEW_PASSWORD_RULE,
  passwordBytes,
} from "@/shared/constants/credential-rules.js";

/**
 * #317 Y10 (kit D-04, ADR-0111): an email is at most 254 characters, and a new
 * password at most 72 bytes in UTF-8, bcrypt's limit. A new password is at least
 * 8 characters (#467, ADR-0129). Login's password is held to neither.
 */
const issues = (rule: typeof zEmail | typeof zPassword, value: unknown) => {
  const result = rule.safeParse(value, { error: zod3Messages });
  return result.success ? [] : result.error.issues.map((i) => i.message);
};

/** An address of that length which only its length can be refused for. */
const emailOf = (length: number) => {
  const local = "a".repeat(64);
  const parts = `${"b".repeat(63)}.`.repeat(2);
  const rest = length - `${local}@${parts}.com`.length;
  return `${local}@${parts}${"c".repeat(rest)}.com`;
};

/** Characters taken from a set by a seeded generator, so a failure repeats. */
const generator = (seed: number) => {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const below = (max: number) => Math.floor(next() * max);
  const text = (from: string, length: number) =>
    Array.from({ length }, () => from[below(from.length)]).join("");
  return { below, text };
};

// #509 (ADR-0146): the user model has a check of its own, `isEmail`, and what it alone refused
// was a 500 on registration.
describe("the address rule and the user model's (#509)", () => {
  // The model itself, on a connection nothing opens.
  const User = initUser(new Sequelize({ dialect: "postgres", logging: false }));
  const model = (address: string) =>
    User.build({ email: address } as never)
      .validate({ fields: ["email"] })
      .then(
        () => true,
        () => false,
      );
  const schema = (address: string) => zEmail.safeParse(address).success;

  it.each([
    ["64 characters before the @", `${"a".repeat(64)}@example.com`, true],
    ["65 characters before the @", `${"a".repeat(65)}@example.com`, false],
    ["a domain part that ends in a hyphen", "jane@example-.com", false],
    ["a domain part of 63 characters", `jane@${"b".repeat(63)}.com`, true],
    ["a domain part of 64 characters", `jane@${"b".repeat(64)}.com`, false],
    ["a top-level domain of 63 letters", `jane@b.${"c".repeat(63)}`, true],
    ["a top-level domain of 64 letters", `jane@b.${"c".repeat(64)}`, false],
    ["a hyphen inside a domain part", "jane.doe+tag@my--site.co.uk", true],
    ["a domain in punycode", "jane@xn--80ak6aa92e.com", true],
  ])("agree on %s", async (_what, address, accepted) => {
    expect({
      schema: schema(address),
      model: await model(address),
    }).toEqual({
      schema: accepted,
      model: accepted,
    });
  });

  it("agree on 20,000 generated addresses: the schema admits none the model refuses", async () => {
    const { below, text } = generator(509);
    let admitted = 0;
    const refusedByModel: string[] = [];
    for (let i = 0; i < 20_000; i++) {
      const local = text("abYZ09_'+-.", 1 + below(i % 3 ? 8 : 70));
      const domain = text("abZ09-.", 1 + below(i % 4 ? 12 : 80));
      const address = `${local}@${domain}.${text("abZ", 2 + below(i % 5 ? 3 : 66))}`;
      if (!schema(address)) continue;
      admitted++;
      if (!(await model(address))) refusedByModel.push(address);
    }
    expect(admitted).toBeGreaterThan(1_000);
    expect(refusedByModel).toEqual([]);
  });
});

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

  it.each([
    ["a new password", zNewPassword, "Password must be at least 8 characters"],
    [
      "its confirmation",
      zPasswordConfirmation,
      "Password confirmation must be at least 8 characters",
    ],
  ])("wants 8 characters of %s", (_label, rule, message) => {
    expect(issues(rule, "a".repeat(7))).toEqual([message]);
    expect(issues(rule, "a".repeat(8))).toEqual([]);
  });

  it("still takes a 6-character password at login, set before the minimum rose", () => {
    expect(issues(zPassword, "a".repeat(6))).toEqual([]);
    expect(issues(zPassword, "a".repeat(5))).toEqual([
      "Password must be at least 6 characters",
    ]);
  });

  it("leaves login's password uncapped", () => {
    expect(issues(zPassword, "a".repeat(300))).toEqual([]);
  });
});
