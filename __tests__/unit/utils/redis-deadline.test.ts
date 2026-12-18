import { describe, it, expect } from "@jest/globals";
import { RedisDeadlineError, withinDeadline } from "@/utils/redis-deadline.js";

// #420, ADR-0121: a Redis that stopped answering keeps `isReady`, so each
// limiter and counter call gives up on it after a deadline.
describe("withinDeadline", () => {
  it("settles as the work does when it answers in time", async () => {
    await expect(withinDeadline(Promise.resolve(7), 50)).resolves.toBe(7);
    await expect(
      withinDeadline(Promise.reject(new Error("WRONGTYPE")), 50),
    ).rejects.toThrow("WRONGTYPE");
  });

  it("rejects with a RedisDeadlineError when the work does not answer", async () => {
    const start = Date.now();

    await expect(
      withinDeadline(new Promise(() => undefined), 30),
    ).rejects.toBeInstanceOf(RedisDeadlineError);
    expect(Date.now() - start).toBeLessThan(1_000);
  });

  it("leaves nothing unhandled when the work fails after the deadline", async () => {
    let fail: (err: Error) => void = () => undefined;
    const late = new Promise<never>((_resolve, reject) => {
      fail = reject;
    });

    await expect(withinDeadline(late, 10)).rejects.toBeInstanceOf(
      RedisDeadlineError,
    );
    // Promise.race holds a handler on it: a rejection now is not unhandled.
    fail(new Error("socket closed"));
    await new Promise((resolve) => setImmediate(resolve));
  });
});
