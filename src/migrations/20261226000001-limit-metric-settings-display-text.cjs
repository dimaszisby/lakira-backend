"use strict";

/**
 * ADR-0143. A metric's chart type and colour are at most 64 characters, which the request
 * schemas and the entity check too (METRIC_DISPLAY_TEXT_RULE).
 *
 * A stored value over the limit goes back to its default: no chart type and no colour is
 * that long. Only the number of rows is logged, never a value.
 *
 * down removes the rule. The values that were reset are not kept anywhere, so it cannot
 * bring them back.
 */

const TABLE = "metric_settings";
const CONSTRAINT = "chk_metric_settings_display_text_length";
const MAX = 64;
const FIELDS = [
  { key: "chartType", fallback: "line" },
  { key: "color", fallback: "#E897A3" },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      /** @param {string} sql */
      const run = (sql) => queryInterface.sequelize.query(sql, { transaction });

      // The rule would refuse a row written between the clean-up and itself.
      await run(`LOCK TABLE "${TABLE}" IN ACCESS EXCLUSIVE MODE`);

      for (const { key, fallback } of FIELDS) {
        const [[reset]] = /** @type {[{ count: number }[], unknown]} */ (
          await run(
            `WITH reset AS (
             UPDATE "${TABLE}"
             SET "display_options" =
               jsonb_set("display_options", '{${key}}', '"${fallback}"')
             WHERE char_length("display_options"->>'${key}') > ${MAX}
             RETURNING 1
           )
           SELECT count(*)::int AS count FROM reset`,
          )
        );
        console.log(
          `[DB PROCESS] ${TABLE}: ${reset.count} ${key} values over ${MAX} characters put back to the default.`,
        );
      }

      console.log(`[DB PROCESS] Adding ${CONSTRAINT}...`);
      await run(
        `ALTER TABLE "${TABLE}" ADD CONSTRAINT "${CONSTRAINT}" CHECK (
           char_length("display_options"->>'chartType') <= ${MAX}
           AND char_length("display_options"->>'color') <= ${MAX}
         )`,
      );
      console.log(`[DB PROCESS] ${CONSTRAINT} added.`);
    });
  },

  down: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log(`[DB PROCESS] Removing ${CONSTRAINT}...`);
      await queryInterface.sequelize.query(
        `ALTER TABLE "${TABLE}" DROP CONSTRAINT "${CONSTRAINT}"`,
        { transaction },
      );
      console.log(`[DB PROCESS] ${CONSTRAINT} removed.`);
    });
  },
};
