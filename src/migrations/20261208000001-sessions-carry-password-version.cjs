"use strict";

/**
 * Issue #387 (ADR-0109).
 *
 * A session carries the version of the password it was opened with, and a refresh refuses
 * one whose version is not the user's: a login, a rotation or an organization switch that
 * inserted its refresh token after a password change's revocation could not be seen by it.
 * users.password_version is bumped by every password write; refresh_tokens.password_version
 * is stamped when a token is issued.
 *
 * Both start at 0, so every session from before this migration stays valid. A constant
 * default is stored without rewriting either table.
 *
 * down drops both columns. Code from before this migration never reads them.
 */

const COLUMN = "password_version";
const TABLES = ["users", "refresh_tokens"];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: async (queryInterface, Sequelize) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      for (const table of TABLES) {
        console.log(`[DB PROCESS] Adding ${table}.${COLUMN}...`);
        await queryInterface.addColumn(
          table,
          COLUMN,
          { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
          { transaction },
        );
      }
      console.log("[DB PROCESS] password_version added.");
    });
  },

  down: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      for (const table of TABLES) {
        console.log(`[DB PROCESS] Dropping ${table}.${COLUMN}...`);
        await queryInterface.removeColumn(table, COLUMN, { transaction });
      }
      console.log("[DB PROCESS] password_version dropped.");
    });
  },
};
