import { jest } from "@jest/globals";
import type { ChannelWrapper } from "amqp-connection-manager";
import type { Channel } from "amqplib";
import {
  connectRabbitMQ,
  disconnectRabbitMQ,
} from "@/shared/infrastructure/queue/RabbitMQConnection.js";
import { ParkingDepthMonitor } from "@/shared/infrastructure/queue/ParkingDepthMonitor.js";
import {
  QUEUES,
  assertTopology,
} from "@/shared/infrastructure/queue/topology.js";
import logger from "@/utils/logger.js";
import { awaitBroker } from "../helpers/broker.js";

/** #376 (audit 2026-11-29 Y62), against a broker: the depth read is the real queue's. */
describe("ParkingDepthMonitor against a broker", () => {
  let inspector: ChannelWrapper;
  let monitor: ParkingDepthMonitor | null = null;

  beforeAll(async () => {
    await awaitBroker(5_000);
    inspector = connectRabbitMQ().createChannel({
      name: "test-parking-monitor",
      setup: (ch: Channel) => assertTopology(ch),
    });
    await inspector.waitForConnect();
    await inspector.purgeQueue(QUEUES.PARKING);
  });

  afterAll(async () => {
    await monitor?.close();
    await inspector?.purgeQueue(QUEUES.PARKING);
    await inspector?.close();
    await disconnectRabbitMQ();
  });

  it("warns with the number of jobs parked, stops once they are gone, and warns again for a new one", async () => {
    const warn = jest.spyOn(logger, "warn");
    const counts = () =>
      (warn.mock.calls as unknown[][])
        .filter(([message]) => String(message).includes("parking queue."))
        .map(([, meta]) => (meta as { count: number }).count);
    for (let i = 0; i < 2; i++) {
      await inspector.sendToQueue(QUEUES.PARKING, Buffer.from("{}"));
    }

    monitor = new ParkingDepthMonitor(50);
    const deadline = Date.now() + 5_000;
    while (counts().length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(new Set(counts())).toEqual(new Set([2]));

    await inspector.purgeQueue(QUEUES.PARKING);
    // A reading already on its way may still have seen them.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const before = counts().length;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(counts()).toHaveLength(before);

    // Still reading: a job parked now is seen.
    await inspector.sendToQueue(QUEUES.PARKING, Buffer.from("{}"));
    while (counts().at(-1) !== 1 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(counts().at(-1)).toBe(1);
    warn.mockRestore();
  });
});
