import { jest } from "@jest/globals";
import { SendPasswordResetEmailHandler } from "@/features/auth/application/use-cases/SendPasswordResetEmailHandler.js";
import type { RequestPasswordReset } from "@/features/auth/application/use-cases/RequestPasswordReset.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { IncomingMessage } from "@/shared/application/ports/MessageHandlerPort.js";
import { isTerminalMessageError } from "@/shared/application/errors/TerminalMessageError.js";
import { SendInFlightError } from "@/shared/application/errors/SendInFlightError.js";

const USER_ID = "8c0e2b1a-4f5d-4e6a-9b7c-1d2e3f4a5b6c";
const QUEUE = "lakira.auth.send-password-reset-email";
const TX = { id: "tx-1" };

const message = (
  body: string,
  messageId: unknown = "msg-1",
): IncomingMessage => ({
  content: Buffer.from(body),
  properties: { messageId },
});

const build = () => {
  const prepareInTransaction = jest.fn(
    async (..._args: unknown[]): Promise<unknown> => "the email",
  );
  const send = jest.fn(async (_message: unknown) => undefined);
  const requestPasswordReset = {
    prepareInTransaction,
    send,
  } as unknown as RequestPasswordReset;
  const idempotency: jest.Mocked<MessageIdempotencyPort> = {
    release: jest.fn(async (_key) => {}),
    complete: jest.fn(async (_key) => {}),
    runOnce: jest.fn(async (_key, work) => {
      await work(TX);
      return "processed" as const;
    }),
  };
  const sut = new SendPasswordResetEmailHandler(
    requestPasswordReset,
    idempotency,
  );
  return { sut, prepareInTransaction, send, idempotency };
};

const terminal = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(isTerminalMessageError(error)).toBe(true);
};

describe("SendPasswordResetEmailHandler", () => {
  it("prepares inside the job's transaction and sends after it commits", async () => {
    const { sut, prepareInTransaction, send, idempotency } = build();

    await sut.handle(message(JSON.stringify({ userId: USER_ID })), {
      queue: QUEUE,
    });

    expect(idempotency.runOnce).toHaveBeenCalledWith(
      { messageId: "msg-1", queue: QUEUE },
      expect.any(Function),
      { pending: true },
    );
    expect(prepareInTransaction).toHaveBeenCalledWith(USER_ID, TX);
    expect(send).toHaveBeenCalledWith("the email");
    expect(idempotency.complete).toHaveBeenCalledTimes(1);
  });

  // durable-password-reset-email D-02: the failure must reach the consumer, which
  // retries; swallowing it would record the message as processed.
  it("lets a failed send throw, so the consumer retries it", async () => {
    const { sut, prepareInTransaction, send } = build();
    send.mockRejectedValueOnce(new Error("smtp down"));

    await expect(
      sut.handle(message(JSON.stringify({ userId: USER_ID })), {
        queue: QUEUE,
      }),
    ).rejects.toThrow("smtp down");
  });

  it("skips a duplicate without sending", async () => {
    const { sut, prepareInTransaction, send, idempotency } = build();
    idempotency.runOnce.mockResolvedValueOnce("duplicate");

    await sut.handle(message(JSON.stringify({ userId: USER_ID })), {
      queue: QUEUE,
    });

    expect(prepareInTransaction).not.toHaveBeenCalled();
  });

  // #378, ADR-0108: a copy that meets another run's send in flight is retried, not acked,
  // so a send that then fails is still made by a later delivery.
  it("throws a retryable error for a copy whose send is in flight", async () => {
    const { sut, prepareInTransaction, send, idempotency } = build();
    idempotency.runOnce.mockResolvedValueOnce("in-flight");

    const error = await sut
      .handle(message(JSON.stringify({ userId: USER_ID })), { queue: QUEUE })
      .then(
        () => null,
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(SendInFlightError);
    expect(isTerminalMessageError(error)).toBe(false);
    expect(prepareInTransaction).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("parks malformed JSON", async () => {
    const { sut, idempotency } = build();

    await terminal(sut.handle(message("{not json"), { queue: QUEUE }));
    expect(idempotency.runOnce).not.toHaveBeenCalled();
  });

  it.each([
    ["no user id", {}],
    ["a user id that is not a UUID", { userId: "user-1" }],
    ["a null body", null],
  ])("parks a job with %s", async (_label, body) => {
    const { sut, idempotency } = build();

    await terminal(sut.handle(message(JSON.stringify(body)), { queue: QUEUE }));
    expect(idempotency.runOnce).not.toHaveBeenCalled();
  });
});
