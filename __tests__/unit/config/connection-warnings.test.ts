import { describe, it, expect, jest } from "@jest/globals";
import { warnWhenConnectionsAreInClearText } from "@/config/connection-warnings.js";

/**
 * #510, finding SEC-20261226-008. Production started with Redis or RabbitMQ in clear text and
 * said nothing. A private network can make that right, so it is a warning, not a refusal.
 */
type Settings = Parameters<typeof warnWhenConnectionsAreInClearText>[0];

const HOST = "store.internal.example";
const PASSWORD = "Str0ngPw";
const SAFE: Settings = {
  NODE_ENV: "production",
  REDIS_URL: `rediss://:${PASSWORD}@${HOST}:6379`,
  REDIS_HOST: HOST,
  RABBITMQ_ENABLED: true,
  RABBITMQ_URL: `amqps://svc:${PASSWORD}@${HOST}:5671`,
  RABBITMQ_HOST: HOST,
};

const warningsFor = (settings: Partial<Settings>): string[] => {
  const warn = jest.fn<(message: string) => void>();
  warnWhenConnectionsAreInClearText({ ...SAFE, ...settings }, warn);
  return warn.mock.calls.map(([message]) => message);
};

describe("warnWhenConnectionsAreInClearText (#510)", () => {
  it.each<[string, Partial<Settings>, string]>([
    ["REDIS_URL", { REDIS_URL: `redis://:${PASSWORD}@${HOST}:6379` }, "Redis"],
    ["REDIS_HOST", { REDIS_URL: undefined }, "Redis"],
    // The settings read a blank URL as none.
    ["REDIS_HOST", { REDIS_URL: "" }, "Redis"],
    [
      "RABBITMQ_URL",
      { RABBITMQ_URL: `amqp://svc:${PASSWORD}@${HOST}:5672` },
      "RabbitMQ",
    ],
    ["RABBITMQ_HOST", { RABBITMQ_URL: undefined }, "RabbitMQ"],
  ])("warns once about %s for %j", (variable, settings, service) => {
    const warnings = warningsFor(settings);

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(new RegExp(`^\\[CONFIG\\] ${variable} `));
    expect(warnings[0]).toContain(service);
    expect(warnings[0]).not.toContain(HOST);
    expect(warnings[0]).not.toContain(PASSWORD);
  });

  it("warns about each of the two", () => {
    expect(
      warningsFor({ REDIS_URL: undefined, RABBITMQ_URL: undefined }),
    ).toHaveLength(2);
  });

  it.each<[string, Partial<Settings>]>([
    ["both use TLS", {}],
    ["a TLS scheme is in capitals", { REDIS_URL: `REDISS://${HOST}:6379` }],
    [
      "both are on this machine",
      {
        REDIS_URL: "redis://localhost:6379",
        REDIS_HOST: "localhost",
        RABBITMQ_URL: undefined,
        RABBITMQ_HOST: "127.0.0.1",
      },
    ],
    [
      "RabbitMQ is off",
      { RABBITMQ_ENABLED: false, RABBITMQ_URL: `amqp://${HOST}` },
    ],
  ])("stays quiet when %s", (_label, settings) => {
    expect(warningsFor(settings)).toEqual([]);
  });

  it.each(["development", "test", "staging"] as const)(
    "stays quiet in %s",
    (nodeEnv) => {
      expect(
        warningsFor({
          NODE_ENV: nodeEnv,
          REDIS_URL: undefined,
          RABBITMQ_URL: undefined,
        }),
      ).toEqual([]);
    },
  );
});
