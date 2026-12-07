import { randomUUID } from "crypto";
import { Sequelize } from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import { SequelizeMessageIdempotency } from "@/shared/infrastructure/queue/SequelizeMessageIdempotency.js";

/**
 * Kit queue-design-hardening, D-01 (audit 2026-09-29, R8). A message is recorded as
 * processed per queue. Keyed on its id alone, a second queue bound to the same routing
 * key received the same id, found it recorded, and skipped work it had never done.
 */
describe("SequelizeMessageIdempotency", () => {
  const idempotency = new SequelizeMessageIdempotency();
  const work = jest.fn(async () => undefined);

  beforeEach(() => work.mockClear());

  it("processes the same message once on each queue it is delivered to", async () => {
    const messageId = randomUUID();

    await expect(
      idempotency.runOnce({ messageId, queue: "q.one" }, work),
    ).resolves.toBe("processed");
    await expect(
      idempotency.runOnce({ messageId, queue: "q.two" }, work),
    ).resolves.toBe("processed");

    expect(work).toHaveBeenCalledTimes(2);
    expect(await models.ProcessedMessage.count({ where: { messageId } })).toBe(
      2,
    );
  });

  it("skips a second delivery to the same queue", async () => {
    const messageId = randomUUID();

    await idempotency.runOnce({ messageId, queue: "q.one" }, work);
    await expect(
      idempotency.runOnce({ messageId, queue: "q.one" }, work),
    ).resolves.toBe("duplicate");

    expect(work).toHaveBeenCalledTimes(1);
  });

  // ADR-0105: the API's fallback releases a job whose send failed, so the worker runs it.
  it("runs a released message again, on that queue only", async () => {
    const messageId = randomUUID();
    await idempotency.runOnce({ messageId, queue: "q.one" }, work);
    await idempotency.runOnce({ messageId, queue: "q.two" }, work);

    await idempotency.release({ messageId, queue: "q.one" });

    await expect(
      idempotency.runOnce({ messageId, queue: "q.one" }, work),
    ).resolves.toBe("processed");
    await expect(
      idempotency.runOnce({ messageId, queue: "q.two" }, work),
    ).resolves.toBe("duplicate");
    expect(work).toHaveBeenCalledTimes(3);
  });

  it("refuses to release an unusable message id", async () => {
    await expect(
      idempotency.release({ messageId: "", queue: "q.one" }),
    ).rejects.toThrow("unusable messageId");
  });
});

/**
 * ADR-0108 (#310, #378): an email job commits its record pending, sends, then marks it
 * complete. A copy reads the record's state: complete is a duplicate, pending is in
 * flight, and pending past the bound is a dead sender's job, run again by one copy.
 */
describe("SequelizeMessageIdempotency, pending records", () => {
  const idempotency = new SequelizeMessageIdempotency({
    pendingStaleAfterMs: 1_000,
  });
  const work = jest.fn(async () => undefined);
  const PENDING = { pending: true } as const;

  beforeEach(() => work.mockClear());

  const record = (messageId: string, queue = "q.one") =>
    models.ProcessedMessage.findOne({ where: { messageId, queue } });

  /** Moves a record's claim an hour back, past any bound. */
  const age = (messageId: string, queue = "q.one") =>
    models.ProcessedMessage.update(
      { processedAt: Sequelize.literal("NOW() - INTERVAL '1 hour'") as never },
      { where: { messageId, queue } },
    );

  it("records a run with no options complete, as before", async () => {
    const messageId = randomUUID();
    await idempotency.runOnce({ messageId, queue: "q.one" }, work);

    expect((await record(messageId))?.completedAt).toBeInstanceOf(Date);
  });

  it("records a pending run pending, and complete marks it done", async () => {
    const messageId = randomUUID();
    const key = { messageId, queue: "q.one" };

    await expect(idempotency.runOnce(key, work, PENDING)).resolves.toBe(
      "processed",
    );
    expect((await record(messageId))?.completedAt).toBeNull();

    await idempotency.complete(key);
    expect((await record(messageId))?.completedAt).toBeInstanceOf(Date);
    await expect(idempotency.runOnce(key, work, PENDING)).resolves.toBe(
      "duplicate",
    );
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("reads a copy of a send still within its bound as in flight", async () => {
    const messageId = randomUUID();
    const key = { messageId, queue: "q.one" };
    await idempotency.runOnce(key, work, PENDING);

    await expect(idempotency.runOnce(key, work, PENDING)).resolves.toBe(
      "in-flight",
    );
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("runs a dead sender's job again once its bound has passed", async () => {
    const messageId = randomUUID();
    const key = { messageId, queue: "q.one" };
    await idempotency.runOnce(key, work, PENDING);
    await age(messageId);

    await expect(idempotency.runOnce(key, work, PENDING)).resolves.toBe(
      "processed",
    );
    expect(work).toHaveBeenCalledTimes(2);
    // The new run's claim is fresh and pending.
    const fresh = await record(messageId);
    expect(fresh?.completedAt).toBeNull();
    expect(Date.now() - (fresh?.processedAt.getTime() ?? 0)).toBeLessThan(
      60_000,
    );
  });

  it("lets one of two racing copies take a dead sender's job", async () => {
    const messageId = randomUUID();
    const key = { messageId, queue: "q.one" };
    await idempotency.runOnce(key, work, PENDING);
    await age(messageId);
    work.mockClear();

    const outcomes = await Promise.all([
      idempotency.runOnce(key, work, PENDING),
      idempotency.runOnce(key, work, PENDING),
    ]);

    expect(outcomes.sort()).toEqual(["in-flight", "processed"]);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("never reclaims a complete record, however old", async () => {
    const messageId = randomUUID();
    const key = { messageId, queue: "q.one" };
    await idempotency.runOnce(key, work, PENDING);
    await idempotency.complete(key);
    await age(messageId);

    await expect(idempotency.runOnce(key, work, PENDING)).resolves.toBe(
      "duplicate",
    );
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("runs a released pending job again", async () => {
    const messageId = randomUUID();
    const key = { messageId, queue: "q.one" };
    await idempotency.runOnce(key, work, PENDING);
    await idempotency.release(key);

    await expect(idempotency.runOnce(key, work, PENDING)).resolves.toBe(
      "processed",
    );
    expect(work).toHaveBeenCalledTimes(2);
  });

  it.each([0, -1, 1.5, 1e21, Number.NaN])("refuses a bound of %p", (bound) => {
    expect(
      () => new SequelizeMessageIdempotency({ pendingStaleAfterMs: bound }),
    ).toThrow("pendingStaleAfterMs");
  });

  it("refuses a pending run on an adapter built with no bound", async () => {
    await expect(
      new SequelizeMessageIdempotency().runOnce(
        { messageId: randomUUID(), queue: "q.one" },
        work,
        PENDING,
      ),
    ).rejects.toThrow("pendingStaleAfterMs");
    expect(work).not.toHaveBeenCalled();
  });
});
