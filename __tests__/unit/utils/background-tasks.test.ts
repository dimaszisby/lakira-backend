import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import {
  drainBackgroundTasks,
  pendingBackgroundTaskCount,
  runInBackground,
  runInRequest,
} from "@/utils/background-tasks.js";

jest.mock("@/utils/logger.js", () => ({
  __esModule: true,
  default: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
  // The message and stack helpers, as the real logger has them, unmasked: no database error here.
  loggableErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : String(e),
  loggableErrorStack: (e: unknown) =>
    e instanceof Error ? e.stack : undefined,
}));

const reportErrorMock = jest.fn();
jest.mock("@/utils/error-report.js", () => ({
  reportError: (...args: unknown[]) => reportErrorMock(...args),
}));

const loggerMock = (
  jest.requireMock("@/utils/logger.js") as {
    default: Record<"info" | "error" | "warn", jest.Mock>;
  }
).default;

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: unknown) => void;
};

const deferred = (): Deferred => {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

// A macrotask boundary: every promise chain that can run has run by then.
const flushMicrotasks = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

describe("background tasks", () => {
  beforeEach(async () => {
    await drainBackgroundTasks();
    jest.clearAllMocks();
  });

  it("tracks a task until it settles", async () => {
    const work = deferred();
    runInBackground("slow", () => work.promise);

    expect(pendingBackgroundTaskCount()).toBe(1);

    work.resolve();
    await flushMicrotasks();

    expect(pendingBackgroundTaskCount()).toBe(0);
  });

  it("drain resolves only after the pending task settles", async () => {
    const work = deferred();
    runInBackground("slow", () => work.promise);

    let drained = false;
    const drain = drainBackgroundTasks().then((abandoned) => {
      drained = true;
      return abandoned;
    });

    await flushMicrotasks();
    expect(drained).toBe(false);

    work.resolve();
    await expect(drain).resolves.toBe(0);
    expect(drained).toBe(true);
  });

  it("drain also waits for work started while it is draining", async () => {
    const first = deferred();
    const second = deferred();
    runInBackground("first", () => first.promise);

    let drained = false;
    const drain = drainBackgroundTasks().then(() => {
      drained = true;
    });

    runInBackground("second", () => second.promise);
    first.resolve();
    await flushMicrotasks();
    expect(drained).toBe(false);

    second.resolve();
    await drain;
    expect(drained).toBe(true);
  });

  it("drain resolves immediately when nothing is pending", async () => {
    await expect(drainBackgroundTasks()).resolves.toBe(0);
  });

  it("drain gives up after the timeout and names what it abandoned", async () => {
    const stuck = deferred();
    runInBackground("stuck-email", () => stuck.promise);

    await expect(drainBackgroundTasks(20)).resolves.toBe(1);
    expect(loggerMock.warn).toHaveBeenCalledTimes(1);
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.stringContaining("abandoning: stuck-email"),
      expect.objectContaining({ pending: ["stuck-email"] }),
    );

    stuck.resolve();
    await drainBackgroundTasks();
  });

  it("logs a rejected task once and does not reject", async () => {
    runInBackground("failing", () => Promise.reject(new Error("smtp down")), {
      userId: "user-1",
    });

    await expect(drainBackgroundTasks()).resolves.toBe(0);
    expect(loggerMock.error).toHaveBeenCalledTimes(1);
    expect(loggerMock.error).toHaveBeenCalledWith(
      "[BACKGROUND] Task failed: failing: smtp down",
      expect.objectContaining({
        userId: "user-1",
        // The error itself, which the logger reduces (log-and-ci-leaks D-01).
        error: expect.objectContaining({ message: "smtp down" }),
        stack: expect.stringContaining("smtp down"),
      }),
    );
  });

  // #425 K65: a failure nobody waits for reached stdout only, a lost email's included.
  it("reports a failed task to Sentry once, by its label and nothing else", async () => {
    const failure = new Error("smtp down");
    runInBackground("failing", () => Promise.reject(failure), {
      userId: "user-1",
    });
    runInBackground("fine", async () => undefined);
    await drainBackgroundTasks();

    expect(reportErrorMock.mock.calls).toEqual([
      [failure, { task: "failing" }],
    ]);
  });

  it("does not reject when the logger itself throws, and still reports", async () => {
    loggerMock.error.mockImplementationOnce(() => {
      throw new Error("logger down");
    });
    runInBackground("failing", () => Promise.reject(new Error("smtp down")));

    await expect(drainBackgroundTasks()).resolves.toBe(0);
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
  });

  it("logs a synchronous throw once and does not throw to the caller", async () => {
    expect(() =>
      runInBackground("throwing", () => {
        throw new Error("boom");
      }),
    ).not.toThrow();

    await drainBackgroundTasks();
    expect(loggerMock.error).toHaveBeenCalledTimes(1);
    expect(loggerMock.error).toHaveBeenCalledWith(
      expect.stringContaining("throwing"),
      expect.objectContaining({
        error: expect.objectContaining({ message: "boom" }),
      }),
    );
  });

  // #392 Q60: a request whose connection shutdown cut is still sending its email.
  describe("runInRequest", () => {
    it("gives the caller the task's result, and is waited for until then", async () => {
      const work = deferred();
      const result = runInRequest("sending", async () => {
        await work.promise;
        return "sent";
      });
      let drained = false;
      const drain = drainBackgroundTasks().then(() => {
        drained = true;
      });
      await flushMicrotasks();

      expect(pendingBackgroundTaskCount()).toBe(1);
      expect(drained).toBe(false);

      work.resolve();
      await expect(result).resolves.toBe("sent");
      await drain;
      expect(pendingBackgroundTaskCount()).toBe(0);
    });

    it("gives the caller the task's error, which it does not log", async () => {
      const failure = new Error("provider down");

      await expect(
        runInRequest("sending", () => Promise.reject(failure)),
      ).rejects.toBe(failure);

      await expect(drainBackgroundTasks()).resolves.toBe(0);
      expect(loggerMock.error).not.toHaveBeenCalled();
      expect(reportErrorMock).not.toHaveBeenCalled();
    });

    it("turns a synchronous throw into a rejection, and tracks nothing", async () => {
      const failure = new Error("no such feature");

      await expect(
        runInRequest("sending", () => {
          throw failure;
        }),
      ).rejects.toBe(failure);

      expect(pendingBackgroundTaskCount()).toBe(0);
    });

    it("is named by a drain that gives up on it", async () => {
      const work = deferred();
      const result = runInRequest("invite-email", () => work.promise);

      await expect(drainBackgroundTasks(20)).resolves.toBe(1);
      expect(loggerMock.warn).toHaveBeenCalledWith(
        expect.stringContaining("invite-email"),
        { pending: ["invite-email"] },
      );

      work.resolve();
      await result;
    });
  });
});
