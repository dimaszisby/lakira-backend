import { jest } from "@jest/globals";
import logger from "@/utils/logger.js";
import { runOnceThenSend } from "@/shared/application/messaging/run-once-then-send.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

/**
 * ADR-0105 (X62 of 2026-11-29): the API's in-process fallback commits the job, then sends
 * holding no connection, and a failed send releases the job's record so the worker can
 * still send a copy that reached the broker.
 */
const TX = { id: "tx" } as unknown as PersistenceTransaction;
const KEY = { messageId: "msg-1", queue: "lakira.auth.send-x" };

const build = (outcome: "processed" | "duplicate" = "processed") => {
  const events: string[] = [];
  const idempotency: jest.Mocked<MessageIdempotencyPort> = {
    runOnce: jest.fn(async (_key, work) => {
      if (outcome === "duplicate") return "duplicate";
      events.push("begin");
      await work(TX);
      events.push("commit");
      return "processed";
    }),
    release: jest.fn(async (_key) => {
      events.push("release");
    }),
  };
  const prepare = jest.fn(async (tx: PersistenceTransaction) => {
    events.push(tx === TX ? "prepare in tx" : "prepare outside");
    return "the message" as string | null;
  });
  const send = jest.fn(async (message: string) => {
    events.push(`send ${message}`);
  });
  return { idempotency, prepare, send, events };
};

describe("runOnceThenSend", () => {
  afterEach(() => jest.restoreAllMocks());

  it("prepares inside the job's transaction and sends after it commits", async () => {
    const { idempotency, prepare, send, events } = build();

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).resolves.toBe("processed");

    expect(idempotency.runOnce).toHaveBeenCalledWith(KEY, expect.any(Function));
    expect(events).toEqual([
      "begin",
      "prepare in tx",
      "commit",
      "send the message",
    ]);
    expect(idempotency.release).not.toHaveBeenCalled();
  });

  it("sends nothing when the worker already ran the job", async () => {
    const { idempotency, prepare, send } = build("duplicate");

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).resolves.toBe("duplicate");

    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing when no email is owed", async () => {
    const { idempotency, prepare, send } = build();
    prepare.mockResolvedValueOnce(null);

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).resolves.toBe("processed");

    expect(send).not.toHaveBeenCalled();
    expect(idempotency.release).not.toHaveBeenCalled();
  });

  it("releases the job and rethrows when the send fails", async () => {
    const { idempotency, prepare, send, events } = build();
    send.mockRejectedValueOnce(new Error("SMTP down"));

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).rejects.toThrow("SMTP down");

    expect(idempotency.release).toHaveBeenCalledWith(KEY);
    expect(events).toEqual(["begin", "prepare in tx", "commit", "release"]);
  });

  it("keeps the record when the caller turns the release off", async () => {
    const { idempotency, prepare, send } = build();
    send.mockRejectedValueOnce(new Error("SMTP down"));

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send, {
        releaseOnFailure: false,
      }),
    ).rejects.toThrow("SMTP down");

    expect(idempotency.release).not.toHaveBeenCalled();
  });

  it("rethrows the send's error, and logs by key, when the release fails too", async () => {
    const { idempotency, prepare, send } = build();
    send.mockRejectedValueOnce(new Error("SMTP down"));
    idempotency.release.mockRejectedValueOnce(new Error("db gone"));
    const error = jest.spyOn(logger, "error").mockImplementation(() => logger);

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).rejects.toThrow("SMTP down");

    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("Could not release"),
      expect.objectContaining({ messageId: "msg-1", queue: KEY.queue }),
    );
  });

  it("releases nothing when the job's own transaction fails", async () => {
    const { idempotency, prepare, send } = build();
    prepare.mockRejectedValueOnce(new Error("constraint"));

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).rejects.toThrow("constraint");

    expect(send).not.toHaveBeenCalled();
    expect(idempotency.release).not.toHaveBeenCalled();
  });
});
