import { Op } from "sequelize";

/**
 * A column that contains the text, whatever the capitalisation. In a LIKE pattern `%` and `_`
 * match any text and `\` escapes the next character, so each is escaped to mean itself (#550 L47).
 */
export const containsText = (text: string) => ({
  [Op.iLike]: `%${text.replace(/[\\%_]/g, "\\$&")}%`,
});
