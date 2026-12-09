import { jest } from "@jest/globals";
import logger from "@/utils/logger.js";
import {
  runOnceThenSend,
  runQueuedSend,
} from "@/shared/application/messaging/run-once-then-send.js";
import { SendInFlightError } from "@/shared/application/errors/SendInFlightError.js";
import { isTerminalMessageError } from "@/shared/application/errors/TerminalMessageError.js";
import type {
  IdempotencyOutcome,
  MessageIdempotencyPort,
} from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

/**
 * ADR-0105 (X62 of 2026-11-29) and ADR-0108 (X62 of 2026-12-04, #378): an email job
 * commits its record as pending, sends holding no connection, then marks the record
 * complete; a failed send releases the record so the next delivery runs the job again.
 */
const TX = { id: "tx" } as unknown as PersistenceTransaction;
const KEY = { messageId: "msg-1", queue: "lakira.auth.send-x" };

const build = (outcome: IdempotencyOutcome = "processed") => {
  const events: string[] = [];
  const idempotency: jest.Mocked<MessageIdempotencyPort> = {
    runOnce: jest.fn(async (_key, work) => {
      if (outcome !== "processed") return outcome;
      events.push("begin");
      await work(TX);
      events.push("commit");
      return "processed";
    }),
    complete: jest.fn(async (_key) => {
      events.push("complete");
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

  it("records the job pending, sends after the commit, then marks it complete", async () => {
    const { idempotency, prepare, send, events } = build();

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).resolves.toBe("processed");

    expect(idempotency.runOnce).toHaveBeenCalledWith(
      KEY,
      expect.any(Function),
      { pending: true },
    );
    expect(events).toEqual([
      "begin",
      "prepare in tx",
      "commit",
      "send the message",
      "complete",
    ]);
    expect(idempotency.release).not.toHaveBeenCalled();
  });

  it("sends nothing, and completes nothing, while another run's send is in flight", async () => {
    const { idempotency, prepare, send } = build("in-flight");

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).resolves.toBe("in-flight");

    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(idempotency.complete).not.toHaveBeenCalled();
  });

  it("logs by key, and still resolves, when marking a sent job complete fails", async () => {
    const { idempotency, prepare, send } = build();
    idempotency.complete.mockRejectedValueOnce(new Error("db gone"));
    const error = jest.spyOn(logger, "error").mockImplementation(() => logger);

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).resolves.toBe("processed");

    expect(send).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("Could not mark a sent job complete"),
      expect.objectContaining({ messageId: "msg-1", queue: KEY.queue }),
    );
  });

  it("sends nothing when the worker already ran the job", async () => {
    const { idempotency, prepare, send } = build("duplicate");

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).resolves.toBe("duplicate");

    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing, and marks the job complete, when no email is owed", async () => {
    const { idempotency, prepare, send, events } = build();
    prepare.mockResolvedValueOnce(null);

    await expect(
      runOnceThenSend(idempotency, KEY, prepare, send),
    ).resolves.toBe("processed");

    expect(send).not.toHaveBeenCalled();
    expect(idempotency.release).not.toHaveBeenCalled();
    expect(events).toEqual(["begin", "commit", "complete"]);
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

describe("runQueuedSend (a worker's email handler)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("throws a retryable SendInFlightError for a copy whose send is in flight (#378)", async () => {
    const { idempotency, prepare, send } = build("in-flight");

    const error = await runQueuedSend(idempotency, KEY, prepare, send).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(SendInFlightError);
    expect(isTerminalMessageError(error)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("acks a duplicate, logging it", async () => {
    const { idempotency, prepare, send } = build("duplicate");
    const info = jest.spyOn(logger, "info").mockImplementation(() => logger);

    await expect(
      runQueuedSend(idempotency, KEY, prepare, send),
    ).resolves.toBeUndefined();

    expect(send).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith("[RABBITMQ] Duplicate message skipped.", {
      messageId: "msg-1",
      queue: KEY.queue,
    });
  });

  it("lets a failed send throw after releasing, so the consumer retries it", async () => {
    const { idempotency, prepare, send } = build();
    send.mockRejectedValueOnce(new Error("SMTP down"));

    await expect(
      runQueuedSend(idempotency, KEY, prepare, send),
    ).rejects.toThrow("SMTP down");
    expect(idempotency.release).toHaveBeenCalledWith(KEY);
  });
});
