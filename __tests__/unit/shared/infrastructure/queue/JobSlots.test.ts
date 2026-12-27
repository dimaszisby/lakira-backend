import { describe, it, expect } from "@jest/globals";
import { JobSlots } from "@/shared/infrastructure/queue/JobSlots.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));

// ADR-0100 (#310, audit 2026-11-14 X62).
describe("JobSlots", () => {
  it("refuses a size below 1, or not whole", () => {
    expect(() => new JobSlots(0)).toThrow(RangeError);
    expect(() => new JobSlots(1.5)).toThrow(RangeError);
    expect(new JobSlots(1).size).toBe(1);
  });

  it("never lets more than its size run at once", async () => {
    const slots = new JobSlots(2);
    let running = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 7 }, async () => {
        const release = await slots.acquire();
        running++;
        most = Math.max(most, running);
        await flush();
        running--;
        release();
      }),
    );

    expect(most).toBe(2);
    expect(slots.running).toBe(0);
    expect(slots.waiting).toBe(0);
  });

  it("serves waiters in the order they arrived", async () => {
    const slots = new JobSlots(1);
    const order: number[] = [];
    const first = await slots.acquire();
    const waiting = [1, 2, 3].map((n) =>
      slots.acquire().then((release) => {
        order.push(n);
        release();
      }),
    );
    expect(slots.waiting).toBe(3);

    first();
    await Promise.all(waiting);

    expect(order).toEqual([1, 2, 3]);
  });

  it("frees a slot once however often its release is called", async () => {
    const slots = new JobSlots(1);
    const release = await slots.acquire();
    let second = false;
    let third = false;
    void slots.acquire().then(() => {
      second = true;
    });
    void slots.acquire().then(() => {
      third = true;
    });

    release();
    release();
    await flush();

    expect(second).toBe(true);
    expect(third).toBe(false);
    expect(slots.running).toBe(1);
  });

  it("drops a waiter whose signal aborts, and still serves the next", async () => {
    const slots = new JobSlots(1);
    const release = await slots.acquire();
    const stop = new AbortController();
    const aborted = slots.acquire(stop.signal);
    let nextServed = false;
    const next = slots.acquire().then((r) => {
      nextServed = true;
      r();
    });

    stop.abort(new Error("stopping"));
    await expect(aborted).rejects.toThrow("stopping");
    expect(slots.waiting).toBe(1);

    release();
    await next;
    expect(nextServed).toBe(true);
    expect(slots.running).toBe(0);
  });

  it("refuses at once when the signal has already aborted", async () => {
    const slots = new JobSlots(1);
    const stop = new AbortController();
    stop.abort(new Error("stopping"));

    await expect(slots.acquire(stop.signal)).rejects.toThrow("stopping");
    expect(slots.running).toBe(0);
  });
});

// #242, ADR-0153: one organization's burst of bulk jobs took every slot, and everyone's
// emails waited for them.
describe("JobSlots with bulk jobs", () => {
  const BULK = { bulk: true };

  it.each([
    [1, 1],
    [2, 1],
    [3, 1],
    [5, 3],
    [10, 8],
  ])("of %i slots, lets bulk jobs take %i", async (size, share) => {
    const slots = new JobSlots(size);
    expect(slots.bulkSize).toBe(share);

    for (let i = 0; i < size + 1; i++) void slots.acquire(undefined, BULK);
    await flush();

    expect(slots.running).toBe(share);
    expect(slots.waiting).toBe(size + 1 - share);
  });

  it("runs another job past the bulk jobs that wait", async () => {
    const slots = new JobSlots(3);
    const release = await slots.acquire(undefined, BULK);
    let secondBulk = false;
    void slots.acquire(undefined, BULK).then(() => {
      secondBulk = true;
    });

    expect(slots.hasRoom(BULK)).toBe(false);
    expect(slots.hasRoom()).toBe(true);
    await slots.acquire();
    await flush();
    expect(secondBulk).toBe(false);

    release();
    await flush();
    expect(secondBulk).toBe(true);
    // The one that waited holds the bulk place now.
    expect(slots.hasRoom(BULK)).toBe(false);
  });

  it("gives a freed slot to the first waiter that may take it", async () => {
    const slots = new JobSlots(3);
    const order: string[] = [];
    const bulk = await slots.acquire(undefined, BULK);
    const email = await slots.acquire();
    await slots.acquire();
    const waiter = (name: string, options?: { bulk: boolean }) =>
      void slots.acquire(undefined, options).then(() => order.push(name));
    waiter("bulk 1", BULK);
    waiter("email 1");
    waiter("email 2");

    // The one bulk place is still taken, so the email behind the bulk job goes first.
    email();
    await flush();
    expect(order).toEqual(["email 1"]);

    // Now either may run, and the bulk job came first.
    bulk();
    await flush();
    expect(order).toEqual(["email 1", "bulk 1"]);
    expect(slots.running).toBe(3);
    expect(slots.waiting).toBe(1);
  });

  it("gives a bulk job's place back once, and none for one that never ran", async () => {
    const slots = new JobSlots(3);
    const release = await slots.acquire(undefined, BULK);
    const stop = new AbortController();
    const aborted = slots.acquire(stop.signal, BULK);
    stop.abort(new Error("stopping"));
    await expect(aborted).rejects.toThrow("stopping");

    release();
    release();
    expect(slots.running).toBe(0);

    void slots.acquire(undefined, BULK);
    void slots.acquire(undefined, BULK);
    await flush();
    expect(slots.running).toBe(1);
    expect(slots.waiting).toBe(1);
  });
});
