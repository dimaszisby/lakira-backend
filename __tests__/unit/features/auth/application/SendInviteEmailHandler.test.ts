import { jest } from "@jest/globals";
import { SendInviteEmailHandler } from "@/features/auth/application/use-cases/SendInviteEmailHandler.js";
import type { InviteUserToOrganization } from "@/features/auth/application/use-cases/InviteUserToOrganization.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { IncomingMessage } from "@/shared/application/ports/MessageHandlerPort.js";
import { isTerminalMessageError } from "@/shared/application/errors/TerminalMessageError.js";

const INVITE_ID = "8c0e2b1a-4f5d-4e6a-9b7c-1d2e3f4a5b6c";
const QUEUE = "lakira.auth.send-invite-email";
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
  const inviteUserToOrganization = {
    prepareInTransaction,
    send,
  } as unknown as InviteUserToOrganization;
  const idempotency: jest.Mocked<MessageIdempotencyPort> = {
    release: jest.fn(async (_key) => {}),
    complete: jest.fn(async (_key) => {}),
    runOnce: jest.fn(async (_key, work) => {
      await work(TX);
      return "processed" as const;
    }),
  };
  const sut = new SendInviteEmailHandler(inviteUserToOrganization, idempotency);
  return { sut, prepareInTransaction, send, idempotency };
};

const terminal = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(isTerminalMessageError(error)).toBe(true);
};

describe("SendInviteEmailHandler", () => {
  it("prepares inside the job's transaction and sends after it commits", async () => {
    const { sut, prepareInTransaction, send, idempotency } = build();

    await sut.handle(message(JSON.stringify({ inviteId: INVITE_ID })), {
      queue: QUEUE,
    });

    expect(idempotency.runOnce).toHaveBeenCalledWith(
      { messageId: "msg-1", queue: QUEUE },
      expect.any(Function),
      { pending: true },
    );
    expect(prepareInTransaction).toHaveBeenCalledWith(INVITE_ID, TX);
    expect(send).toHaveBeenCalledWith("the email");
    expect(idempotency.complete).toHaveBeenCalledTimes(1);
  });

  // durable-invite-email D-02: the failure must reach the consumer, which
  // retries; swallowing it would record the message as processed.
  it("lets a failed send throw, so the consumer retries it", async () => {
    const { sut, prepareInTransaction, send } = build();
    send.mockRejectedValueOnce(new Error("smtp down"));

    await expect(
      sut.handle(message(JSON.stringify({ inviteId: INVITE_ID })), {
        queue: QUEUE,
      }),
    ).rejects.toThrow("smtp down");
  });

  it("skips a duplicate without sending", async () => {
    const { sut, prepareInTransaction, send, idempotency } = build();
    idempotency.runOnce.mockResolvedValueOnce("duplicate");

    await sut.handle(message(JSON.stringify({ inviteId: INVITE_ID })), {
      queue: QUEUE,
    });

    expect(prepareInTransaction).not.toHaveBeenCalled();
  });

  it("parks malformed JSON", async () => {
    const { sut, idempotency } = build();

    await terminal(sut.handle(message("{not json"), { queue: QUEUE }));
    expect(idempotency.runOnce).not.toHaveBeenCalled();
  });

  it.each([
    ["no invite id", {}],
    ["an invite id that is not a UUID", { inviteId: "invite-1" }],
    ["a null body", null],
  ])("parks a job with %s", async (_label, body) => {
    const { sut, idempotency } = build();

    await terminal(sut.handle(message(JSON.stringify(body)), { queue: QUEUE }));
    expect(idempotency.runOnce).not.toHaveBeenCalled();
  });
});
