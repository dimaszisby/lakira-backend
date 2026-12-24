import { jest } from "@jest/globals";
import { ScheduleEmailVerification } from "@/features/auth/application/use-cases/ScheduleEmailVerification.js";
import type { RequestEmailVerification } from "@/features/auth/application/use-cases/RequestEmailVerification.js";
import type { RunInBackground } from "@/shared/application/ports/BackgroundTaskPort.js";
import type { EmailMessage } from "@/features/auth/application/ports/EmailSender.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import type {
  IdempotencyOutcome,
  MessageIdempotencyPort,
} from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import {
  EXCHANGES,
  QUEUES,
  ROUTING_KEYS,
} from "@/shared/application/messaging/job-routes.js";
import logger from "@/utils/logger.js";

const USER_ID = "8c0e2b1a-4f5d-4e6a-9b7c-1d2e3f4a5b6c";
const TX = { id: "tx" } as unknown as PersistenceTransaction;
const MESSAGE = { to: "a@example.com" } as EmailMessage;

const build = (enabled: boolean, outcome: IdempotencyOutcome = "processed") => {
  const queue: jest.Mocked<MessageQueuePort> = {
    isEnabled: jest.fn(() => enabled),
    publish: jest.fn(async () => undefined),
    close: jest.fn(async () => undefined),
  };
  const idempotency: jest.Mocked<MessageIdempotencyPort> = {
    runOnce: jest.fn(async (_key, work) => {
      if (outcome === "processed") await work(TX);
      return outcome;
    }),
    complete: jest.fn(async () => undefined),
    release: jest.fn(async () => undefined),
  };
  const email = {
    execute: jest.fn<RequestEmailVerification["execute"]>(
      async () => undefined,
    ),
    prepareInTransaction: jest.fn<
      RequestEmailVerification["prepareInTransaction"]
    >(async () => MESSAGE),
    send: jest.fn<RequestEmailVerification["send"]>(async () => undefined),
  };
  // The tasks handed over, unstarted: nothing here is awaited by the request.
  const tasks: (() => Promise<unknown>)[] = [];
  const runInBackground = jest.fn<RunInBackground>((_label, task) => {
    tasks.push(task);
  });
  const sut = new ScheduleEmailVerification(
    queue,
    email as unknown as RequestEmailVerification,
    idempotency,
    runInBackground,
  );
  return { sut, queue, idempotency, email, runInBackground, tasks };
};

describe("ScheduleEmailVerification", () => {
  beforeEach(() => {
    jest.spyOn(logger, "warn").mockImplementation(() => logger);
    jest.spyOn(logger, "info").mockImplementation(() => logger);
  });
  afterEach(() => jest.restoreAllMocks());

  it("publishes the user id, and nothing else, when the queue is on", async () => {
    const { sut, queue, runInBackground } = build(true);

    await sut.execute({ userId: USER_ID, reason: "register" });

    expect(queue.publish).toHaveBeenCalledTimes(1);
    const [exchange, payload, options] = queue.publish.mock.calls[0];
    expect(exchange).toBe(EXCHANGES.JOBS);
    // durable-verification-email D-02: no address, no token in the broker.
    expect(payload).toEqual({ userId: USER_ID });
    expect(options.routingKey).toBe(ROUTING_KEYS.AUTH_SEND_VERIFICATION_EMAIL);
    expect(options.messageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(runInBackground).not.toHaveBeenCalled();
  });

  it("gives every job its own message id", async () => {
    const { sut, queue } = build(true);

    await sut.execute({ userId: USER_ID, reason: "register" });
    await sut.execute({ userId: USER_ID, reason: "resend" });

    const [first, second] = queue.publish.mock.calls.map(
      ([, , options]) => options.messageId,
    );
    expect(first).not.toBe(second);
  });

  // D-04: a failed publish never fails the request. queue-failure-paths D-03 (audit
  // 2026-10-20 X68): the publish may have reached the broker, so the fallback is the job
  // itself, under the same message id, and the worker's copy is a duplicate.
  it("runs the job in the background, under the message id it tried to publish", async () => {
    const { sut, queue, idempotency, email, runInBackground, tasks } =
      build(true);
    queue.publish.mockRejectedValueOnce(new Error("Timeout"));

    await expect(
      sut.execute({ userId: USER_ID, reason: "resend" }),
    ).resolves.toBeUndefined();

    expect(runInBackground).toHaveBeenCalledWith(
      "verification-email:resend",
      expect.any(Function),
      { userId: USER_ID },
    );
    await tasks[0]!();
    const { messageId } = queue.publish.mock.calls[0][2];
    expect(idempotency.runOnce).toHaveBeenCalledWith(
      { messageId, queue: QUEUES.AUTH_SEND_VERIFICATION_EMAIL },
      expect.any(Function),
      { pending: true },
    );
    expect(email.prepareInTransaction).toHaveBeenCalledWith(USER_ID, TX);
    expect(email.send.mock.calls).toEqual([[MESSAGE]]);
    expect(email.execute).not.toHaveBeenCalled();
  });

  it.each<[IdempotencyOutcome]>([["duplicate"], ["in-flight"]])(
    "sends nothing after a failed publish when the worker has the job: %s",
    async (outcome) => {
      const { sut, queue, email, tasks } = build(true, outcome);
      queue.publish.mockRejectedValueOnce(new Error("Timeout"));

      await sut.execute({ userId: USER_ID, reason: "resend" });
      await tasks[0]!();

      expect(email.send).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        "[RABBITMQ] Verification email sent, or being sent, by the worker.",
        {
          userId: USER_ID,
          messageId: queue.publish.mock.calls[0][2].messageId,
        },
      );
    },
  );

  it("sends in the background when the queue is off", async () => {
    const { sut, queue, idempotency, email, runInBackground, tasks } =
      build(false);

    await sut.execute({ userId: USER_ID, reason: "register" });

    expect(queue.publish).not.toHaveBeenCalled();
    expect(runInBackground).toHaveBeenCalledWith(
      "verification-email:register",
      expect.any(Function),
      { userId: USER_ID },
    );
    expect(email.execute).not.toHaveBeenCalled();
    await tasks[0]!();
    expect(email.execute.mock.calls).toEqual([[{ userId: USER_ID }]]);
    expect(idempotency.runOnce).not.toHaveBeenCalled();
  });
});
