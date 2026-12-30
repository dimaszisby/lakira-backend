import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import http from "http";
import { buildServerShutdownSteps } from "@/server-shutdown.js";
import {
  drainBackgroundTasks,
  runInBackground,
} from "@/utils/background-tasks.js";
import type { StopKind } from "@/utils/shutdown.js";

jest.mock("@/utils/logger.js", () => ({
  __esModule: true,
  default: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

/**
 * The API's side of worker-shutdown.test.ts. A required Redis gone for good stopped it with
 * exit code 1, and that code skipped the drain, so an email being sent was cut off (#425 K64).
 */
const build = ({ rabbitMQ = true, monitor = false } = {}) => {
  const order: string[] = [];
  const closing = (name: string) =>
    jest.fn(async () => {
      order.push(name);
    });
  const server = {
    close: jest.fn((done: () => void) => {
      order.push("http");
      done();
    }),
  } as unknown as http.Server;
  const steps = buildServerShutdownSteps(() => ({
    server,
    closeDatabase: closing("database"),
    disconnectRedis: closing("redis"),
    queueMonitor: monitor ? { close: closing("queue-monitor") } : null,
    disconnectRabbitMQ: rabbitMQ ? closing("rabbitmq") : null,
  }));
  return { steps, order };
};

/** An email still being sent when the process stops. */
const sending = (order: string[]) => {
  let finish!: () => void;
  const sent = new Promise<void>((resolve) => (finish = resolve));
  runInBackground("email", async () => {
    await sent;
    order.push("email");
  });
  return finish;
};

describe("the API's shutdown steps", () => {
  beforeEach(async () => {
    await drainBackgroundTasks();
  });

  it.each<[StopKind]>([["clean"], ["failed"]])(
    "wait for work in progress, its connections still open, when it stops %s",
    async (kind) => {
      const { steps, order } = build();
      const finish = sending(order);

      const stopped = steps(kind);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(order).toEqual(["http"]);

      finish();
      await stopped;
      expect(order).toEqual(["http", "email", "database", "redis", "rabbitmq"]);
    },
  );

  it("wait for nothing after a crash", async () => {
    const { steps, order } = build();
    const finish = sending(order);

    await steps("crashed");

    expect(order).toEqual(["http", "database", "redis", "rabbitmq"]);
    finish();
  });

  // #561: a lost connection clears the monitor's readings, and the last metrics need them.
  it.each<[StopKind]>([["clean"], ["crashed"]])(
    "close the queue monitor ahead of its connection, when it stops %s",
    async (kind) => {
      const { steps, order } = build({ monitor: true });

      await steps(kind);

      expect(order.slice(-2)).toEqual(["queue-monitor", "rabbitmq"]);
    },
  );

  it("leave out what the process never opened", async () => {
    const order: string[] = [];
    await buildServerShutdownSteps(() => ({
      server: null,
      closeDatabase: async () => {
        order.push("database");
      },
      disconnectRedis: async () => {
        order.push("redis");
      },
      queueMonitor: null,
      disconnectRabbitMQ: null,
    }))("clean");

    expect(order).toEqual(["database", "redis"]);
  });
});
