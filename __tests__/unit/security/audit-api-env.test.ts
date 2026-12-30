import { describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";
import { auditApiEnv } from "../../../scripts/security/audit-api-env.js";

/**
 * The API that a security audit tests is started with settings the seed writes (#349). The
 * app also reads the `.env` files of its folder, and they fill whatever the seed left out:
 * telemetry and a Redis elsewhere came in that way (#552, L81).
 */
const seed = {
  connection: {
    host: "127.0.0.1",
    port: 55432,
    user: "postgres",
    password: "p@ss/word",
    database: "security_audit_20261230_101500",
  },
  port: 5055,
};

const REDIS = { host: "127.0.0.1", port: "56379", password: "" };

/** Address settings the audit leaves to a `.env` file, and why that is harmless. */
const UNUSED: Record<string, string> = {
  DATABASE_URL: "DEVELOPMENT_DATABASE_URL wins over it",
  TEST_DATABASE_URL: "read with NODE_ENV=test only",
  STAGING_DATABASE_URL: "read with NODE_ENV=staging only",
  PRODUCTION_DATABASE_URL: "read with NODE_ENV=production only",
  RABBITMQ_URL: "RABBITMQ_ENABLED is false",
  RABBITMQ_HOST: "RABBITMQ_ENABLED is false",
  MAILPIT_URL: "EMAIL_PROVIDER is console",
  FRONTEND_RESET_URL: "printed in an email, never called",
  FRONTEND_VERIFY_URL: "printed in an email, never called",
  FRONTEND_INVITE_URL: "printed in an email, never called",
  FRONTEND_EMAIL_CHANGE_URL: "printed in an email, never called",
};

/** Every setting of the app whose name says that it holds an address. */
const addressSettings = [
  ...fs
    .readFileSync(
      path.resolve(__dirname, "../../../src/config/zodEnv.ts"),
      "utf-8",
    )
    .matchAll(/^ {6}([A-Z][A-Z0-9_]*_(?:URL|HOST|ENDPOINT|DSN)):/gm),
].map(([, name]) => name);

describe("the settings of the API a security audit tests", () => {
  const settings = auditApiEnv(seed, REDIS);

  it("finds the address settings", () => {
    expect(addressSettings).toEqual(
      expect.arrayContaining([
        "DB_HOST",
        "REDIS_URL",
        "SENTRY_DSN",
        "OTEL_EXPORTER_OTLP_ENDPOINT",
      ]),
    );
  });

  // A new address setting fails here until it is set, or listed above with a reason.
  it.each(addressSettings)("decides about %s, once", (name) => {
    expect([name in settings, name in UNUSED].filter(Boolean)).toHaveLength(1);
  });

  it("lists no setting that is gone", () => {
    expect(addressSettings).toEqual(
      expect.arrayContaining(Object.keys(UNUSED)),
    );
  });

  it("names this machine or nothing in each", () => {
    for (const name of addressSettings.filter((key) => key in settings)) {
      const value = settings[name];
      const host = value.includes("://") ? new URL(value).hostname : value;
      expect([name, host]).toEqual([
        name,
        expect.stringMatching(/^(?:|127\.0\.0\.1)$/),
      ]);
    }
  });

  // What makes the reasons above true.
  it("turns off what would use the rest", () => {
    expect(settings).toMatchObject({
      NODE_ENV: "development",
      EMAIL_PROVIDER: "console",
      RABBITMQ_ENABLED: "false",
      REDIS_URL: "",
      OTEL_EXPORTER_OTLP_ENDPOINT: "",
      SENTRY_DSN: "",
    });
  });

  it("points the API at the seed's database and Redis", () => {
    expect(settings).toMatchObject({
      DB_NAME: seed.connection.database,
      DEVELOPMENT_DATABASE_URL:
        "postgres://postgres:p%40ss%2Fword@127.0.0.1:55432/security_audit_20261230_101500",
      REDIS_HOST: "127.0.0.1",
      REDIS_PORT: "56379",
    });
  });

  it("refuses a Redis that is not this machine", () => {
    expect(() =>
      auditApiEnv(seed, { ...REDIS, host: "redis.example.com" }),
    ).toThrow("REDIS_HOST must be this machine");
  });

  it("makes a new token secret each time", () => {
    expect(auditApiEnv(seed, REDIS).JWT_SECRET).not.toBe(settings.JWT_SECRET);
  });
});
