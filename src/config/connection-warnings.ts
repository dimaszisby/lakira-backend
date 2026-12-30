import type { Env } from "./zodEnv.js";
import { isLoopbackUrl } from "./frontend-urls.js";

type Connections = Pick<
  Env,
  | "NODE_ENV"
  | "REDIS_URL"
  | "REDIS_HOST"
  | "RABBITMQ_ENABLED"
  | "RABBITMQ_URL"
  | "RABBITMQ_HOST"
  | "OTEL_EXPORTER_OTLP_ENDPOINT"
>;

/**
 * Production says at every start that a connection to Redis, RabbitMQ or the telemetry backend is
 * in clear text. A warning and not a refusal, since a private network can make that right (#510,
 * ADR-0036). It names the variable, never the address: a connection URL holds a password.
 */
export const warnWhenConnectionsAreInClearText = (
  env: Connections,
  warn: (message: string) => void,
): void => {
  if (env.NODE_ENV !== "production") return;

  const check = (
    service: string,
    tlsScheme: string,
    url: { name: string; value: string | undefined },
    host: { name: string; value: string },
  ) => {
    // Without a URL, both clients connect by host and port, which has no TLS.
    if (url.value && new URL(url.value).protocol === `${tlsScheme}:`) return;
    // The settings copy a URL's host into the host's own field.
    if (isLoopbackUrl(`http://${host.value}`)) return;
    warn(
      `[CONFIG] ${url.value ? url.name : host.name} connects to ${service} in clear text, password included. That is right on a private network only; anywhere else, set ${url.name} to a ${tlsScheme}:// address.`,
    );
  };

  check(
    "Redis",
    "rediss",
    { name: "REDIS_URL", value: env.REDIS_URL },
    { name: "REDIS_HOST", value: env.REDIS_HOST },
  );
  const telemetry = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (
    telemetry &&
    new URL(telemetry).protocol !== "https:" &&
    !isLoopbackUrl(telemetry)
  ) {
    warn(
      "[CONFIG] OTEL_EXPORTER_OTLP_ENDPOINT sends traces and metrics in clear text, its credential included. That is right on a private network only; anywhere else, use an https:// address.",
    );
  }
  if (!env.RABBITMQ_ENABLED) return;
  check(
    "RabbitMQ",
    "amqps",
    { name: "RABBITMQ_URL", value: env.RABBITMQ_URL },
    { name: "RABBITMQ_HOST", value: env.RABBITMQ_HOST },
  );
};
