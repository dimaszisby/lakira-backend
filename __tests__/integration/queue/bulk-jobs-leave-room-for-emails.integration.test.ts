import type { ChannelWrapper } from "amqp-connection-manager";
import type { Channel } from "amqplib";
import { randomUUID } from "node:crypto";
import { buildWiredAuthFeature } from "@/composition/auth.js";
import sequelize from "@/config/db.js";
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
import { createUserRow } from "../helpers/db-fixtures.js";
import { awaitBroker } from "../helpers/broker.js";
import { HELD_RETRY_MS, takeHeldRetries } from "../helpers/retries.js";

/**
 * #242 (ADR-0153), against a broker and the database. With one organization's bulk jobs
 * queued, a password-reset email waited 11 s for them: they held every slot. They now
 * leave some free, so the email goes out while every bulk job that may run is still
 * running, each with its transaction open.
 *
 * Nothing here is timed. The bulk jobs wait on a gate the test opens, and the control,
 * which does not call them bulk, shows the email waiting for a slot while they do.
 */
const EMAIL_QUEUE = QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL;
// Any other work queue: a consumer says whether its jobs are bulk, not its queue.
const BULK_QUEUE = QUEUES.AUTH_SEND_ACCOUNT_NOTICE;
const SLOTS = 4;
const BULK_JOBS = SLOTS + 2;
const TIMEOUT_MS = 10_000;

const until = async (check: () => Promise<boolean> | boolean, what: string) => {
  const deadline = Date.now() + TIMEOUT_MS;
  while (!(await check())) {
    if (Date.now() > deadline)
      throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};

describe("bulk jobs leave room for emails, against a broker", () => {
  let inspector: ChannelWrapper;
  let consumers: RabbitMQConsumer[] = [];
  // Opened in afterEach too, so a failed assertion cannot leave a job held and the
  // consumers' drain waiting on it.
  let releaseBulk = () => {};

  const purge = async () => {
    for (const queue of [EMAIL_QUEUE, BULK_QUEUE]) {
      await inspector.purgeQueue(queue);
      await takeHeldRetries(inspector, queue);
    }
  };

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
      name: "test-bulk-jobs-inspector",
      setup: (ch: Channel) => assertTopology(ch),
    });
    await inspector.waitForConnect();
    for (const queue of [EMAIL_QUEUE, BULK_QUEUE]) {
      if ((await inspector.checkQueue(queue)).consumerCount !== 0) {
        throw new Error(
          `Another consumer is attached to ${queue}. Is another integration run going?`,
        );
      }
    }
  });

  beforeEach(purge);

  afterEach(async () => {
    releaseBulk();
    await Promise.all(consumers.map((consumer) => consumer.close()));
    consumers = [];
  });

  afterAll(async () => {
    await purge();
    await inspector?.close();
    await disconnectRabbitMQ();
  });

  /** More bulk jobs than slots, each held in its transaction, then one reset email. */
  const start = async (bulk: boolean) => {
    const slots = new JobSlots(SLOTS);
    const jobs = { running: 0, done: 0 };
    const sent: string[] = [];
    const gate = new Promise<void>((resolve) => {
      releaseBulk = resolve;
    });
    const auth = buildWiredAuthFeature({
      emailSender: {
        send: async ({ to }) => {
          sent.push(to);
        },
      },
    });
    const user = await createUserRow();
    consumers = [
      new RabbitMQConsumer({
        slots,
        bulk: false,
        queue: EMAIL_QUEUE,
        handler: (msg, context) =>
          auth.sendPasswordResetEmailHandler.handle(msg, context),
        retryBaseDelayMs: HELD_RETRY_MS,
      }),
      new RabbitMQConsumer({
        slots,
        bulk,
        queue: BULK_QUEUE,
        handler: async () => {
          await sequelize.transaction(async () => {
            jobs.running++;
            await gate;
          });
          jobs.running--;
          jobs.done++;
        },
        retryBaseDelayMs: HELD_RETRY_MS,
      }),
    ];
    await until(async () => {
      const counts = await Promise.all(
        [EMAIL_QUEUE, BULK_QUEUE].map(
          async (queue) => (await inspector.checkQueue(queue)).consumerCount,
        ),
      );
      return counts.every((count) => count === 1);
    }, "both consumers to register");

    const publish = (queue: string, body: object) =>
      inspector.sendToQueue(queue, Buffer.from(JSON.stringify(body)), {
        messageId: randomUUID(),
        persistent: false,
      });
    for (let i = 0; i < BULK_JOBS; i++) await publish(BULK_QUEUE, {});
    const share = bulk ? slots.bulkSize : SLOTS;
    await until(
      () => jobs.running === share && slots.waiting === BULK_JOBS - share,
      "the bulk jobs to fill their share",
    );
    await publish(EMAIL_QUEUE, { userId: user.id });
    return { slots, jobs, sent, share, to: user.get("email") };
  };

  it(
    "sends an email while bulk jobs fill their share and more wait",
    async () => {
      const { jobs, sent, share, to } = await start(true);

      await until(() => sent.length === 1, "the email to send");
      expect(sent).toEqual([to]);
      expect(share).toBeLessThan(SLOTS);
      expect(jobs).toEqual({ running: share, done: 0 });

      releaseBulk();
      await until(() => jobs.done === BULK_JOBS, "every bulk job to finish");
      await Promise.all(consumers.map((consumer) => consumer.close()));
      consumers = [];
      for (const queue of [EMAIL_QUEUE, BULK_QUEUE]) {
        expect((await inspector.checkQueue(queue)).messageCount).toBe(0);
        expect(await takeHeldRetries(inspector, queue)).toBe(0);
      }
    },
    TIMEOUT_MS * 3,
  );

  // The control: the same jobs, not called bulk, are #242 as it was.
  it(
    "makes the email wait when the jobs are not called bulk",
    async () => {
      const { slots, jobs, sent, share } = await start(false);

      await until(
        () => slots.waiting === BULK_JOBS - share + 1,
        "the email to wait for a slot",
      );
      expect(sent).toHaveLength(0);
      expect(jobs).toEqual({ running: SLOTS, done: 0 });

      releaseBulk();
      await until(() => sent.length === 1, "the email to send");
    },
    TIMEOUT_MS * 3,
  );
});
