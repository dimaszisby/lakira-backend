import { randomBytes } from "node:crypto";
import type { AuditSeed } from "./audit-seed.js";
import { requireLocalHost } from "./audit-target.js";

export const databaseUrl = ({
  host,
  port,
  user,
  password,
  database,
}: AuditSeed["connection"]): string => {
  const url = new URL("postgres://localhost");
  url.hostname = host;
  url.port = String(port);
  url.username = encodeURIComponent(user);
  url.password = encodeURIComponent(password);
  url.pathname = database;
  return url.href;
};

/**
 * The settings of the API an audit tests. Limits the matrix would trip are raised; the
 * lockout is the real one.
 *
 * The API reads the `.env` files of its folder too, and they fill whatever is left out here.
 * So an address it would use is set, or blank: nothing leaves this machine, whatever such a
 * file says. `audit-api-env.test.ts` holds the list against the app's own settings (#552).
 */
export const auditApiEnv = (
  seed: Pick<AuditSeed, "connection" | "port">,
  redis: { host: string; port: string; password: string },
): Record<string, string> => {
  const { host, port, user, password, database } = seed.connection;
  const plenty = "100000";
  return {
    NODE_ENV: "development",
    PORT: String(seed.port),
    DB_HOST: host,
    DB_PORT: String(port),
    DB_USER: user,
    DB_PASSWORD: password,
    DB_NAME: database,
    DEVELOPMENT_DATABASE_URL: databaseUrl(seed.connection),
    JWT_SECRET: randomBytes(48).toString("base64url"),
    // It wins over the three below.
    REDIS_URL: "",
    REDIS_HOST: requireLocalHost("REDIS_HOST", redis.host),
    REDIS_PORT: redis.port,
    REDIS_PASSWORD: redis.password,
    RABBITMQ_ENABLED: "false",
    ENABLE_DUMMY_ENDPOINTS: "true",
    EMAIL_PROVIDER: "console",
    SENTRY_DSN: "",
    OTEL_EXPORTER_OTLP_ENDPOINT: "",
    TRUST_PROXY: "1",
    RATE_LIMIT_GLOBAL_MAX: plenty,
    RATE_LIMIT_USER_MAX: plenty,
    RATE_LIMIT_ANALYTICS_MAX: plenty,
    RATE_LIMIT_SWITCH_ORG_MAX: plenty,
    RATE_LIMIT_INVITE_USER_MAX: plenty,
    RATE_LIMIT_PASSWORD_RESET_IP_MAX: plenty,
    RATE_LIMIT_PASSWORD_RESET_EMAIL_MAX: plenty,
  };
};
