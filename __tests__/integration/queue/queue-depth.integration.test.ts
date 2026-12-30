import type { ChannelWrapper } from "amqp-connection-manager";
import type { Channel, ConsumeMessage } from "amqplib";
import {
  connectRabbitMQ,
  disconnectRabbitMQ,
} from "@/shared/infrastructure/queue/RabbitMQConnection.js";
import { QueueDepthMonitor } from "@/shared/infrastructure/queue/QueueDepthMonitor.js";
import {
  QUEUES,
  assertTopology,
} from "@/shared/infrastructure/queue/topology.js";
import { awaitBroker } from "../helpers/broker.js";

/** #561, against a broker: the numbers are the real queue's, with and without a worker. */
describe("QueueDepthMonitor against a broker", () => {
  const QUEUE = QUEUES.AUTH_SEND_INVITE_EMAIL;
  let inspector: ChannelWrapper;
  let monitor: QueueDepthMonitor | null = null;

  const reading = () =>
    monitor?.readings.find(({ queue }) => queue === QUEUE) ?? null;
  const until = async (done: () => boolean) => {
    const deadline = Date.now() + 5_000;
    while (!done() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };

  beforeAll(async () => {
    await awaitBroker(5_000);
    inspector = connectRabbitMQ().createChannel({
      name: "test-queue-depth",
      setup: async (ch: Channel) => {
        await assertTopology(ch);
        await ch.prefetch(1);
      },
    });
    await inspector.waitForConnect();
    await inspector.purgeQueue(QUEUE);
  });

  afterAll(async () => {
    await monitor?.close();
    await inspector?.purgeQueue(QUEUE);
    await inspector?.close();
    await disconnectRabbitMQ();
  });

  it("counts jobs that pile up with no worker, then behind one that is busy", async () => {
    for (let i = 0; i < 3; i++) {
      await inspector.sendToQueue(QUEUE, Buffer.from("{}"));
    }
    monitor = new QueueDepthMonitor(50);
    await until(() => reading()?.waiting === 3);
    expect(reading()).toEqual({ queue: QUEUE, waiting: 3, consumers: 0 });

    // A worker that took one job and is still at it, as behind a slow email provider.
    let held: ConsumeMessage | undefined;
    const { consumerTag } = await inspector.consume(
      QUEUE,
      (job) => (held = job),
      { noAck: false },
    );
    await until(() => reading()?.waiting === 2);
    expect(reading()).toEqual({ queue: QUEUE, waiting: 2, consumers: 1 });
    await inspector.cancel(consumerTag);
    // Unanswered, it would go back to the queue after the last purge.
    inspector.ack(held!);
  });
});
