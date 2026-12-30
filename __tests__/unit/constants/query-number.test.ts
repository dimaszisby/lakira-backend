import { z } from "zod";
import { zQueryNumber } from "@/constants/zod/zod-rules.js";
import { ZodMessages } from "@/constants/zod/zod-messages.js";
// example-domain:start
import { listMetricQueryViaCursor } from "@/features/metric-log/infrastructure/http/schema.zod.js";
// example-domain:end
import { parseQueryNumber } from "@/shared/utils/query-number.js";
import { zod3Messages } from "@/shared/utils/zod3-messages.js";

/**
 * #416 (ADR-0136): `filter[logValue]` was read through `Number()`, so `"0x10"` was 16 and
 * `" 5 "` was 5, and a repeated parameter silently took its first value. A query number is
 * written as JSON writes one, exponent included, since the spec says `type: number`.
 */
const NUMBERS: Array<[string, number]> = [
  ["0", 0],
  ["0.0", 0],
  ["5", 5],
  ["5.5", 5.5],
  ["007", 7],
  ["1000000", 1_000_000],
  // How JavaScript writes 0.0000001, and Python 1e16.
  ["1e-7", 0.0000001],
  ["1e+16", 1e16],
  ["1E3", 1000],
];

const NOT_NUMBERS = [
  "0x10",
  "0b11",
  "0o17",
  " 5 ",
  "5 ",
  "",
  " ",
  ".5",
  "5.",
  "+5",
  "--5",
  "1,5",
  "1_000",
  "1e",
  "e5",
  "abc",
  "NaN",
  "Infinity",
  "-Infinity",
  // Past the largest double, which reads as Infinity.
  "1e400",
  "9".repeat(400),
  "١٢",
];

describe("parseQueryNumber", () => {
  it.each(NUMBERS)("reads %j as %d", (raw, expected) => {
    expect(parseQueryNumber(raw)).toBe(expected);
  });

  it("reads a negative number, for the caller's bounds to judge", () => {
    expect(parseQueryNumber("-1.5")).toBe(-1.5);
  });

  it.each(NOT_NUMBERS)("does not read %j", (raw) => {
    expect(parseQueryNumber(raw)).toBeUndefined();
  });
});

const query = z.object({ value: zQueryNumber({ min: 0 }).optional() });

const parse = (input: Record<string, unknown>) => {
  const result = query.safeParse(input, { error: zod3Messages });
  return result.success
    ? { value: result.data.value }
    : { issues: result.error.issues.map((i) => i.message) };
};

describe("zQueryNumber", () => {
  it.each(NUMBERS)("reads %j as %d", (raw, expected) => {
    expect(parse({ value: raw })).toEqual({ value: expected });
  });

  it.each([
    ...NOT_NUMBERS,
    null,
    ["5", "6"],
    ["5"],
    { a: "5" },
    Number.POSITIVE_INFINITY,
  ])("refuses %j, once", (raw) => {
    expect(parse({ value: raw })).toEqual({
      issues: [ZodMessages.common.queryNumber],
    });
  });

  it("keeps the bound's own message for a number below it", () => {
    const result = parse({ value: "-1" });
    expect(result.issues).toHaveLength(1);
    expect(result.issues?.[0]).not.toBe(ZodMessages.common.queryNumber);
  });

  it("leaves an absent parameter absent", () => {
    expect(parse({})).toEqual({ value: undefined });
  });
});

// example-domain:start
describe("GET /metric-logs filter[logValue]", () => {
  const filterOf = (input: Record<string, unknown>) => {
    const result = listMetricQueryViaCursor.safeParse(input);
    return result.success ? { filter: result.data.filter } : "refused";
  };

  it.each([
    ["flat", (v: unknown) => ({ "filter[logValue]": v })],
    ["nested", (v: unknown) => ({ filter: { logValue: v } })],
  ])("follows the rule in its %s spelling", (_name, spell) => {
    expect(filterOf(spell("0"))).toEqual({ filter: { logValue: 0 } });
    expect(filterOf(spell("5.5"))).toEqual({ filter: { logValue: 5.5 } });
    expect(filterOf(spell("0x10"))).toBe("refused");
    expect(filterOf(spell(["5", "6"]))).toBe("refused");
    expect(filterOf(spell("-1"))).toBe("refused");
  });
});
// example-domain:end
