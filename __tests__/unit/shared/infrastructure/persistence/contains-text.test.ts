import { Op } from "sequelize";
import { containsText } from "@/shared/infrastructure/persistence/contains-text.js";

describe("containsText", () => {
  it.each([
    ["sleep", "%sleep%"],
    ["100%", "%100\\%%"],
    ["a_b", "%a\\_b%"],
    ["a\\b", "%a\\\\b%"],
    ["%_%", "%\\%\\_\\%%"],
  ])("looks for %j with the pattern %j", (text, pattern) => {
    expect(containsText(text)).toEqual({ [Op.iLike]: pattern });
  });
});
