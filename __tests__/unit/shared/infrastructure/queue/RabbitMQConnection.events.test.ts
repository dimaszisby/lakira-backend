import { EventEmitter } from "node:events";
import { describe, it, expect, jest } from "@jest/globals";

// #317 Y4: the connection's failure lines hand the logger the error itself,
// never its message as a string, which the logger's masking never sees
// (ADR-0059).
const manager = new EventEmitter();

jest.mock("amqp-connection-manager", () => ({
  __esModule: true,
  default: { connect: jest.fn(() => manager) },
}));
jest.mock("@/config/envManager.js", () => ({
  env: {
    RABBITMQ_URL: "amqp://queue.example",
    RABBITMQ_USER: "svc",
    RABBITMQ_PASSWORD: "secret",
    RABBITMQ_HOST: "queue.example",
    RABBITMQ_PORT: 5672,
    RABBITMQ_VHOST: "/",
  },
}));
jest.mock("@/utils/logger.js", () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const logger = (
  jest.requireMock("@/utils/logger.js") as {
    default: { warn: jest.Mock; error: jest.Mock };
  }
).default;

describe("connectRabbitMQ", () => {
  it("logs a disconnect and a failed connect with the error object", async () => {
    const { connectRabbitMQ } =
      await import("@/shared/infrastructure/queue/RabbitMQConnection.js");
    connectRabbitMQ();

    const dropped = new Error("socket closed");
    manager.emit("disconnect", { err: dropped });
    const refused = new Error("ACCESS_REFUSED");
    manager.emit("connectFailed", { err: refused });

    expect(logger.warn).toHaveBeenCalledWith("[RABBITMQ] Disconnected.", {
      error: dropped,
    });
    expect(logger.error).toHaveBeenCalledWith("[RABBITMQ] Connection failed.", {
      error: refused,
    });
  });
});
