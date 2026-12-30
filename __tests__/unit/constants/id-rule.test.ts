import {
  zGuid,
  // example-domain:start
  zMetricCategoryId,
  zMetricOriginalId,
  // example-domain:end
  zUUID,
} from "@/constants/zod/zod-rules.js";
import { zod3Messages } from "@/shared/utils/zod3-messages.js";

/**
 * #509 (ADR-0146). Postgres takes an id in capitals and answers with it in lower case, while
 * the code compares ids, and names cache entries, as text. So an id is read in lower case.
 */
const LOWER = "abcdef00-1234-4abc-8def-abcdef012345";
const CAPITALS = LOWER.toUpperCase();

describe("the id rules (#509)", () => {
  it.each([
    ["zUUID", zUUID],
    // example-domain:start
    ["zMetricCategoryId", zMetricCategoryId],
    ["zMetricOriginalId", zMetricOriginalId],
    // example-domain:end
    ["zGuid", zGuid("Invalid Thing ID")],
  ])("%s reads an id in lower case", (_name, rule) => {
    expect(rule.parse(CAPITALS)).toBe(LOWER);
    expect(rule.parse(LOWER)).toBe(LOWER);
  });

  it("still refuses what is not an id, with the text it is given or the default one", () => {
    const messageOf = (rule: typeof zUUID) =>
      rule
        .safeParse("not-an-id", { error: zod3Messages })
        .error?.issues.map(({ message }) => message);
    expect(messageOf(zGuid("Invalid Thing ID"))).toEqual(["Invalid Thing ID"]);
    expect(messageOf(zGuid())).toEqual(["Invalid uuid"]);
  });
});
