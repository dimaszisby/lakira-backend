import type { ChannelWrapper } from "amqp-connection-manager";
import type { Channel } from "amqplib";
import { randomUUID } from "node:crypto";
import { buildWiredAuthFeature } from "@/composition/auth.js";
import type {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import type { MessageHandler } from "@/shared/application/ports/MessageHandlerPort.js";
import {
  connectRabbitMQ,
  disconnectRabbitMQ,
} from "@/shared/infrastructure/queue/RabbitMQConnection.js";
import { RabbitMQConsumer } from "@/shared/infrastructure/queue/RabbitMQConsumer.js";
import { JobSlots } from "@/shared/infrastructure/queue/JobSlots.js";
import {
  QUEUES,
  assertTopology,
} from "@/shared/infrastructure/queue/topology.js";
import sequelize from "@/config/db.js";
import { createUserRow } from "../helpers/db-fixtures.js";
import { awaitBroker } from "../helpers/broker.js";
import { HELD_RETRY_MS, takeHeldRetries } from "../helpers/retries.js";

/**
 * #310 (K60 of the dated run of 2026-12-16; ADR-0119), against a broker and the
 * database. The audit gave a worker two slots, held two reset sends for 9 s,
 * and queued a dummy-log job, which sends nothing: it started 9.1 s later, held
 * back by sends that hold no connection. A job now frees its slot once its
 * transaction settles, so that job runs while both sends are still held.
 *
 * Nothing here is timed. The sends wait on a gate the test opens, and the
 * control, which drops `afterTransaction` as the consumer did before, shows the
 * other job waiting for a slot while they do.
 */
const RESET_QUEUE = QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL;
const OTHER_QUEUE = QUEUES.METRIC_LOG_GENERATE_DUMMY;
const SLOTS = 2;
const TIMEOUT_MS = 10_000;

/** A provider whose sends all wait until the test opens the gate. */
class HeldEmailSender implements EmailSender {
  sent: EmailMessage[] = [];
  inFlight = 0;
  private open!: () => void;
  private readonly gate = new Promise<void>((resolve) => {
    this.open = resolve;
  });

  async send(message: EmailMessage): Promise<void> {
    this.inFlight++;
    await this.gate;
    this.inFlight--;
    this.sent.push(message);
  }

  releaseAll(): void {
    this.open();
  }
}

/** Connections the app's pool has lent out now. */
const poolInUse = () =>
  (sequelize.connectionManager as unknown as { pool: { using: number } }).pool
    .using;

const until = async (check: () => Promise<boolean> | boolean, what: string) => {
  const deadline = Date.now() + TIMEOUT_MS;
  while (!(await check())) {
    if (Date.now() > deadline)
      throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};

describe("a job's slot is freed when its transaction settles, against a broker", () => {
  let inspector: ChannelWrapper;
  let consumers: RabbitMQConsumer[] = [];
  // Opened in afterEach too, so a failed assertion cannot leave a send held
  // and the consumers' drain waiting on it.
  let held: HeldEmailSender | null = null;

  beforeAll(async () => {
    try {
      await awaitBroker(5_000);
    } catch (error) {
      await disconnectRabbitMQ();
      throw new Error(
        `RabbitMQ is not reachable (${String(error)}). Start it with \`docker compose up -d rabbitmq\`.`,
      );
    }
    inspector = connectRabbitMQ().createChannel({
      name: "test-slots-free-at-commit-inspector",
      setup: (ch: Channel) => assertTopology(ch),
    });
    await inspector.waitForConnect();
    for (const queue of [RESET_QUEUE, OTHER_QUEUE]) {
      if ((await inspector.checkQueue(queue)).consumerCount !== 0) {
        throw new Error(
          `Another consumer is attached to ${queue}. Is another integration run going?`,
        );
      }
    }
  });

  beforeEach(async () => {
    await inspector.purgeQueue(RESET_QUEUE);
    await inspector.purgeQueue(OTHER_QUEUE);
    await takeHeldRetries(inspector, RESET_QUEUE);
    await takeHeldRetries(inspector, OTHER_QUEUE);
  });

  afterEach(async () => {
    held?.releaseAll();
    held = null;
    await Promise.all(consumers.map((consumer) => consumer.close()));
    consumers = [];
  });

  afterAll(async () => {
    await inspector?.purgeQueue(RESET_QUEUE);
    await inspector?.purgeQueue(OTHER_QUEUE);
    await inspector?.close();
    await disconnectRabbitMQ();
  });

  /**
   * Two reset jobs whose sends are held, then a job that sends nothing, on two
   * consumers sharing the worker's slots. `freesAtCommit: false` hands the
   * reset handler a context without `afterTransaction`, as before ADR-0119.
   * `prefetch` is the reset queue's own; fewer than the jobs, and only that many send.
   */
  const start = async (freesAtCommit: boolean, prefetch = SLOTS) => {
    const slots = new JobSlots(SLOTS);
    const sender = new HeldEmailSender();
    held = sender;
    const feature = buildWiredAuthFeature({ emailSender: sender });
    const other = { started: false, done: false };

    const resetHandler: MessageHandler = (msg, context) =>
      feature.sendPasswordResetEmailHandler.handle(
        msg,
        freesAtCommit ? context : { queue: context.queue },
      );
    consumers = [
      new RabbitMQConsumer({
        slots,
        queue: RESET_QUEUE,
        handler: resetHandler,
        prefetch,
        retryBaseDelayMs: HELD_RETRY_MS,
      }),
      new RabbitMQConsumer({
        slots,
        queue: OTHER_QUEUE,
        handler: async () => {
          other.started = true;
          await Promise.resolve();
          other.done = true;
        },
        retryBaseDelayMs: HELD_RETRY_MS,
      }),
    ];
    await until(async () => {
      const counts = await Promise.all(
        [RESET_QUEUE, OTHER_QUEUE].map(
          async (queue) => (await inspector.checkQueue(queue)).consumerCount,
        ),
      );
      return counts.every((count) => count === 1);
    }, "both consumers to register");

    for (let i = 0; i < SLOTS; i++) {
      const user = await createUserRow();
      await inspector.sendToQueue(
        RESET_QUEUE,
        Buffer.from(JSON.stringify({ userId: user.id })),
        { messageId: randomUUID(), persistent: false },
      );
    }
    await until(() => sender.inFlight === prefetch, "the sends to be held");

    await inspector.sendToQueue(OTHER_QUEUE, Buffer.from("{}"), {
      messageId: randomUUID(),
      persistent: false,
    });
    return { slots, sender, other };
  };

  it(
    "runs a job that sends nothing while two reset jobs send, on two slots",
    async () => {
      const { slots, sender, other } = await start(true);

      await until(() => other.done, "the other job to run");
      await until(() => slots.running === 0, "every slot to be free");
      expect(sender.inFlight).toBe(SLOTS); // both sends are still held
      expect(sender.sent).toHaveLength(0);
      // K60's premise: a held send holds no connection (ADR-0108).
      expect(poolInUse()).toBe(0);

      sender.releaseAll();
      await until(() => sender.sent.length === SLOTS, "both emails to send");
      await Promise.all(consumers.map((consumer) => consumer.close()));
      consumers = [];

      // Every message was acked: none went back to its queue on close.
      expect((await inspector.checkQueue(RESET_QUEUE)).messageCount).toBe(0);
      expect((await inspector.checkQueue(OTHER_QUEUE)).messageCount).toBe(0);
      expect(new Set(sender.sent.map((m) => m.to)).size).toBe(SLOTS);
      for (const queue of [RESET_QUEUE, OTHER_QUEUE]) {
        expect(await takeHeldRetries(inspector, queue)).toBe(0);
      }
    },
    TIMEOUT_MS * 3,
  );

  // #438 J68: the prefetch counts a queue's sends, so a slow provider does hold back the
  // later jobs of the queue it sends from. Another queue's jobs go on.
  it(
    "holds back the next job of its own queue past the prefetch, and no other queue's",
    async () => {
      const { sender, other } = await start(true, 1);

      await until(() => other.done, "the other queue's job to run");
      expect(sender.inFlight).toBe(1);
      expect(sender.sent).toHaveLength(0);
      // The second reset job is still in its queue: the broker has not handed it over.
      expect((await inspector.checkQueue(RESET_QUEUE)).messageCount).toBe(1);

      sender.releaseAll();
      await until(() => sender.sent.length === SLOTS, "both emails to send");
    },
    TIMEOUT_MS * 3,
  );

  // The control: a job that keeps its slot through its send holds the other
  // job back, which is K60 as the audit reproduced it.
  it(
    "without the release at commit, the other job waits on the held sends",
    async () => {
      const { slots, sender, other } = await start(false);

      await until(() => slots.waiting === 1, "the other job to wait");
      expect(other.started).toBe(false);
      expect(slots.running).toBe(SLOTS);

      sender.releaseAll();
      await until(() => other.done, "the other job to run once a send ends");
      await until(() => sender.sent.length === SLOTS, "both emails to send");
    },
    TIMEOUT_MS * 3,
  );
});
