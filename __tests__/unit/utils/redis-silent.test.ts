import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import {
  REDIS_COMMAND_DEADLINE_MS,
  REDIS_SILENT_DEADLINE_MS,
  RedisDeadlineError,
  withinDeadline,
} from "@/utils/redis-deadline.js";

const never = () => new Promise<never>(() => undefined);

/** How long `withinDeadline` waits on a command that gets no answer. */
const waited = async (work: () => Promise<unknown>): Promise<number> => {
  const start = Date.now();
  let ms = -1;
  void work().catch(() => {
    ms = Date.now() - start;
  });
  await jest.advanceTimersByTimeAsync(REDIS_COMMAND_DEADLINE_MS);
  return ms;
};

const answer = () => withinDeadline(Promise.resolve("PONG"));

// #447 H63: each command of a request waited out its own 500 ms on a Redis that had just shown
// it was not answering, so a login, which sends four in a row, took over 2 s.
describe("a Redis that stopped answering", () => {
  beforeEach(async () => {
    jest.useFakeTimers();
    await answer();
  });

  afterEach(async () => {
    await answer();
    jest.useRealTimers();
  });

  it("gets the whole deadline once, and a short one until it answers", async () => {
    expect(await waited(() => withinDeadline(never()))).toBe(
      REDIS_COMMAND_DEADLINE_MS,
    );
    expect(await waited(() => withinDeadline(never()))).toBe(
      REDIS_SILENT_DEADLINE_MS,
    );
    expect(await waited(() => withinDeadline(never()))).toBe(
      REDIS_SILENT_DEADLINE_MS,
    );

    await answer();

    expect(await waited(() => withinDeadline(never()))).toBe(
      REDIS_COMMAND_DEADLINE_MS,
    );
  });

  it("is answering again once a late reply arrives", async () => {
    let reply: (value: string) => void = () => undefined;
    const late = withinDeadline(
      new Promise<string>((resolve) => {
        reply = resolve;
      }),
    );
    const missed = expect(late).rejects.toBeInstanceOf(RedisDeadlineError);
    await jest.advanceTimersByTimeAsync(REDIS_COMMAND_DEADLINE_MS);
    await missed;

    reply("OK");
    await jest.advanceTimersByTimeAsync(0);

    expect(await waited(() => withinDeadline(never()))).toBe(
      REDIS_COMMAND_DEADLINE_MS,
    );
  });

  it("is not answering when its connection drops", async () => {
    await waited(() => withinDeadline(never()));

    await expect(
      withinDeadline(Promise.reject(new Error("Socket closed unexpectedly"))),
    ).rejects.toThrow("Socket closed");

    expect(await waited(() => withinDeadline(never()))).toBe(
      REDIS_SILENT_DEADLINE_MS,
    );
  });

  it("gives a caller that names its deadline that one", async () => {
    await waited(() => withinDeadline(never()));

    expect(
      await waited(() => withinDeadline(never(), REDIS_COMMAND_DEADLINE_MS)),
    ).toBe(REDIS_COMMAND_DEADLINE_MS);
  });
});
