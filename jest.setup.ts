//jest.setup.ts

import { jest } from "@jest/globals";
import { QueryTypes } from "sequelize";
import { setImmediate } from "timers";
import app from "./src/server.js";
import sequelize from "./src/config/db.js";
import { disconnectRedis } from "./src/utils/redis-client.js";
import request, { watchAnswers } from "./__tests__/helpers/request.js";
import {
  failOnMissingAnswers,
  holdToTheSpec,
} from "./__tests__/integration/helpers/answers-in-the-spec.js";
import { env } from "./src/config/envManager.js";
import logger from "./src/utils/logger.js";
import { drainBackgroundTasks } from "./src/utils/background-tasks.js";

const skipDbLifecycle = process.env.SKIP_DB_LIFECYCLE === "true";
jest.setTimeout(40000);
const DRAIN_TIMEOUT_MS = 5000;

if (skipDbLifecycle) {
  logger.info("[PROCESS] SKIP_DB_LIFECYCLE enabled — skipping DB bootstrap.");
}

// Ensure Jest uses the correct test environment
if (!env.NODE_ENV) {
  throw new Error("[ERROR] NODE_ENV not set. Check your .env.test file.");
}

logger.info(`🛠 Jest running in environment: ${env.NODE_ENV}`);
// The name only: the URL holds the login, and this goes into the CI log (#549, L28).
const { TEST_DATABASE_URL } = env;
logger.info(
  `Test database: ${TEST_DATABASE_URL ? new URL(TEST_DATABASE_URL).pathname.slice(1) : env.DB_NAME}`,
);
logger.info(`DB_HOST: ${env.DB_HOST}`);
logger.info(`DB_PORT: ${env.DB_PORT}`);

// Ensure immediate functions are available in Jest
global.setImmediate = setImmediate;

/**
 * Check the Database Before Running Tests
 *
 * No server is started here: each request opens its own, on a free port
 * (`__tests__/helpers/request.ts`). One on a fixed port ended the run when
 * another process held it (#376).
 */
if (!skipDbLifecycle) {
  beforeAll(async () => {
    try {
      await sequelize.authenticate();
      logger.info("[PROCESS] Database connection established.");
    } catch (error) {
      logger.error("[ERROR] during test setup:", error);
      throw error;
    }
  });
} else {
  beforeAll(async () => {
    await disconnectRedis();
  });
}

/**
 * Every answer a test gets must be one the spec lists (#436 J21)
 */
watchAnswers(holdToTheSpec);
afterEach(failOnMissingAnswers);

/**
 * Clean Up Database After Each Test (Truncate Tables)
 */
if (!skipDbLifecycle) {
  beforeEach(async () => {
    try {
      // A task still writing would deadlock with the TRUNCATE (ADR-0054).
      // Bounded, so a stuck task is named in the log instead of timing out.
      await drainBackgroundTasks(DRAIN_TIMEOUT_MS);

      logger.info("🛑 Starting raw SQL table truncation...");

      const result = (await sequelize.query(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public';",
        { type: QueryTypes.SELECT },
      )) as { tablename: string }[] | unknown;
      const tables = Array.isArray(result)
        ? (result as { tablename: string }[])
        : [];

      for (const table of tables) {
        const tableName = table.tablename;
        if (["SequelizeMeta", "SequelizeData"].includes(tableName)) {
          continue;
        }
        await sequelize.query(
          `TRUNCATE TABLE "${tableName}" RESTART IDENTITY CASCADE;`,
        );
      }

      logger.info("[PROCESS] Completed raw SQL table truncation.");
    } catch (error) {
      logger.error("[ERROR] during table truncation:", error);
      throw error;
    }
  });
}

/**
 * Close the Connections After Tests
 */
afterAll(async () => {
  if (skipDbLifecycle) {
    return;
  }

  try {
    await drainBackgroundTasks(DRAIN_TIMEOUT_MS);

    await sequelize.close();
    logger.info("[PROCESS] Database connection closed.");

    await disconnectRedis();
  } catch (error) {
    logger.error("[ERROR] closing connections:", error);
  }
});

// Export test request helper
export const testRequest = request(app);
