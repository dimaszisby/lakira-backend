import { z } from "zod";
import { zQueryInteger } from "@/constants/zod/zod-rules.js";
import { ZodMessages } from "@/constants/zod/zod-messages.js";
import { zod3Messages } from "@/shared/utils/zod3-messages.js";

/**
 * #374 Z23 (ADR-0118): `z.coerce.number()` read `"0x10"` as 16, `"1e1"` as 10 and
 * `" 5 "` as 5, which the spec's `type: integer` refuses. A query integer is digits
 * only; the bounds still apply after.
 */
const limit = z.object({
  limit: zQueryInteger({ min: 1, max: 100 }).default(20),
});

const parse = (query: Record<string, unknown>) => {
  const result = limit.safeParse(query, { error: zod3Messages });
  return result.success
    ? { value: result.data.limit }
    : { issues: result.error.issues.map((i) => i.message) };
};

describe("zQueryInteger", () => {
  it.each([
    ["5", 5],
    ["100", 100],
    ["007", 7],
  ])("reads %j as %d", (raw, expected) => {
    expect(parse({ limit: raw })).toEqual({ value: expected });
  });

  it.each(["0x10", "1e1", " 5 ", "", "-1", "1.5", "+5", "١٢"])(
    "refuses %j as not digits",
    (raw) => {
      expect(parse({ limit: raw })).toEqual({
        issues: [ZodMessages.common.queryInteger],
      });
    },
  );

  it("refuses a digit string past the safe-integer range, once", () => {
    expect(parse({ limit: "99999999999999999999" })).toEqual({
      issues: [ZodMessages.common.queryInteger],
    });
  });

  it("refuses null", () => {
    expect(parse({ limit: null })).toEqual({
      issues: [ZodMessages.common.queryInteger],
    });
  });

  it("refuses a repeated parameter", () => {
    expect(parse({ limit: ["1", "2"] })).toEqual({
      issues: [ZodMessages.common.queryInteger],
    });
  });

  it("applies the default when the parameter is absent", () => {
    expect(parse({})).toEqual({ value: 20 });
  });

  it.each(["0", "101"])("keeps the bounds' own message for %j", (raw) => {
    const result = parse({ limit: raw });
    expect(result.issues).toHaveLength(1);
    expect(result.issues?.[0]).not.toBe(ZodMessages.common.queryInteger);
  });

  it("takes no upper bound when none is given", () => {
    const page = zQueryInteger({ min: 1 });
    expect(page.parse("123456")).toBe(123456);
    expect(page.safeParse("0").success).toBe(false);
  });
});
