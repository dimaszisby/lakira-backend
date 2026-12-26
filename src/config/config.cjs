const path = require("path");
const dotenv = require("dotenv");

const envFile = `.env.${process.env.NODE_ENV || "development"}`;
dotenv.config({ path: path.resolve(envFile) });

const NODE_ENV = process.env.NODE_ENV || "development";

// As src/config/db.ts: the CA in DB_SSL_CA, a literal \n read as a newline
// (database-tls-and-staging-refusals D-04).
const sslCa = () => {
  const value = process.env.DB_SSL_CA;
  return value && value.trim() ? value.replace(/\\n/g, "\n") : undefined;
};

// Read as the app reads it (zodEnv.ts lower-cases the value), so FALSE means the
// same to the migrations as to the server (#317 X1).
const sslRejectUnauthorized = () =>
  (process.env.DB_SSL_REJECT_UNAUTHORIZED ?? "").toLowerCase() !== "false";

const buildSslOptions = () => ({
  require: true,
  rejectUnauthorized: sslRejectUnauthorized(),
  ...(sslCa() ? { ca: sslCa() } : {}),
});

// How long a migration waits for a table's lock before Postgres refuses it. A
// waiting ALTER TABLE holds up every later read of that table, so the running
// release stops answering for as long as one long query holds the lock, and
// nothing ended the wait but the deploy job's own limit. Refused, the deploy
// fails before the release goes out, and a re-run tries again (#447 H71).
const MIGRATION_LOCK_TIMEOUT_MS = 10_000;

const config = {
  development: {
    url: process.env.DEVELOPMENT_DATABASE_URL,
    dialect: "postgres",
    // Migration SQL is printed only on request, as the app's own DB_LOGGING does
    // (kit log-redaction-coverage, D-17).
    logging: process.env.DB_LOGGING === "true" ? console.log : false,
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    dialectOptions: { ssl: false },
  },
  test: {
    url: process.env.TEST_DATABASE_URL,
    dialect: "postgres",
    logging: false,
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    dialectOptions: { ssl: false },
  },
  staging: {
    url: process.env.STAGING_DATABASE_URL,
    dialect: "postgres",
    logging: false,
    dialectOptions: {
      ssl: buildSslOptions(),
      lock_timeout: MIGRATION_LOCK_TIMEOUT_MS,
    },
  },
  production: {
    url: process.env.PRODUCTION_DATABASE_URL,
    dialect: "postgres",
    // Never in production: statement text carries values. The schema refuses
    // DB_LOGGING=true there, but sequelize-cli reads this file without it.
    logging: false,
    dialectOptions: {
      ssl: buildSslOptions(),
      lock_timeout: MIGRATION_LOCK_TIMEOUT_MS,
    },
  },
};

if (!Object.prototype.hasOwnProperty.call(config, NODE_ENV)) {
  throw new Error(
    `[ERROR]: No configuration found for environment: ${NODE_ENV}`,
  );
}

if (NODE_ENV === "staging" || NODE_ENV === "production") {
  const urlVar = `${NODE_ENV.toUpperCase()}_DATABASE_URL`;
  if (!process.env[urlVar]) {
    throw new Error(
      `[ERROR]: ${urlVar} is required for NODE_ENV="${NODE_ENV}" but is not set.`,
    );
  }
}

// Migrations connect outside the Zod schema, so they refuse an unverified
// production connection themselves (database-tls-and-staging-refusals D-01).
if (NODE_ENV === "production" && !sslRejectUnauthorized()) {
  throw new Error(
    '[ERROR]: DB_SSL_REJECT_UNAUTHORIZED cannot be "false" when NODE_ENV="production": the database certificate must be verified.',
  );
}

module.exports = config;
