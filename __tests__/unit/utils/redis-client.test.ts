import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import { disconnectRedis, isRedisReady } from "@/utils/redis-client.js";

type AsyncFn<T = void, Args extends any[] = any[]> = (
  ...args: Args
) => Promise<T>;
type AsyncMock<T = void, Args extends any[] = any[]> = jest.MockedFunction<
  AsyncFn<T, Args>
>;
type MockRedisClient = {
  isOpen: boolean;
  isReady: boolean;
  disconnect: AsyncMock<void, []>;
  on: jest.Mock;
  connect: AsyncMock<void, []>;
  quit: AsyncMock<void, []>;
  unref: jest.Mock;
  del: AsyncMock<void, [string | string[]]>;
  scan: AsyncMock<{ cursor: number; keys: string[] }, [number, unknown]>;
};

// Swap the real redis client with an in-memory mock so we control connection state + cursor responses.
jest.mock("redis", () => {
  const mockRedisClient: MockRedisClient = {
    isOpen: false,
    isReady: false,
    disconnect: jest.fn() as AsyncMock<void, []>,
    on: jest.fn(),
    connect: jest.fn() as AsyncMock<void, []>,
    quit: jest.fn() as AsyncMock<void, []>,
    unref: jest.fn(),
    del: jest.fn() as AsyncMock<void, [string | string[]]>,
    scan: jest.fn() as AsyncMock<
      { cursor: number; keys: string[] },
      [number, unknown]
    >,
  };

  mockRedisClient.connect.mockResolvedValue(undefined);
  mockRedisClient.quit.mockResolvedValue(undefined);
  mockRedisClient.disconnect.mockResolvedValue(undefined);
  mockRedisClient.del.mockResolvedValue(undefined);
  mockRedisClient.scan.mockResolvedValue({
    cursor: 0,
    keys: [] as string[],
  });

  const captured: {
    config?: {
      disableOfflineQueue?: boolean;
      socket?: { reconnectStrategy?: unknown };
    };
  } = {};

  return {
    createClient: (config: {
      disableOfflineQueue?: boolean;
      socket?: { reconnectStrategy?: unknown };
    }) => {
      captured.config = config;
      return mockRedisClient;
    },
    __mockClient: mockRedisClient,
    __captured: captured,
  };
});

const { __mockClient: mockRedisClient } = jest.requireMock("redis") as {
  __mockClient: MockRedisClient;
};

jest.mock("@/config/envManager.js", () => ({
  env: {
    NODE_ENV: "test",
    REDIS_HOST: "127.0.0.1",
    REDIS_PORT: "6379",
    REDIS_PASSWORD: undefined,
    REDIS_REQUIRED: false,
    ENABLE_REDIS_INTEGRATION: false,
  },
}));

const { env: envMock } = jest.requireMock("@/config/envManager.js") as {
  env: {
    NODE_ENV: string;
    REDIS_HOST: string;
    REDIS_PORT: string;
    REDIS_PASSWORD?: string;
    REDIS_REQUIRED: boolean;
    ENABLE_REDIS_INTEGRATION: boolean;
  };
};

// Silence logger output during tests and let assertions capture the payloads instead.
// Exposed as both a default export and top-level props: redis-client imports
// `logger, { flushLogs }`, while these tests read `loggerMock.info` directly.
jest.mock("@/utils/logger.js", () => {
  const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return {
    __esModule: true,
    default: log,
    ...log,
    flushLogs: jest.fn(async () => undefined),
  };
});

const loggerMock = jest.requireMock("@/utils/logger.js") as {
  info: jest.Mock;
  warn: jest.Mock;
  error: jest.Mock;
  flushLogs: jest.Mock;
};

describe("redis-client utils", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRedisClient.isOpen = true;
    mockRedisClient.isReady = true;
    mockRedisClient.scan.mockResolvedValue({
      cursor: 0,
      keys: [] as string[],
    });
  });

  describe("readiness (#420, ADR-0121)", () => {
    it("builds the client with no offline queue", () => {
      const { __captured } = jest.requireMock("redis") as {
        __captured: { config?: { disableOfflineQueue?: boolean } };
      };

      expect(__captured.config?.disableOfflineQueue).toBe(true);
    });

    it("is ready only when the client is, not when it is merely open", () => {
      // Reconnecting: connect() was called, so the client is open, but a command
      // sent now would fail or wait.
      mockRedisClient.isOpen = true;
      mockRedisClient.isReady = false;

      expect(isRedisReady()).toBe(false);

      mockRedisClient.isReady = true;
      expect(isRedisReady()).toBe(true);
    });
  });

  describe("disconnectRedis", () => {
    it("logs and skips quit when redis already closed", async () => {
      mockRedisClient.isOpen = false;

      await disconnectRedis();

      expect(mockRedisClient.quit).not.toHaveBeenCalled();
      expect(loggerMock.info).toHaveBeenCalledWith(
        "[PROCESS] Redis client already closed.",
      );
    });

    // With no offline queue a reconnecting client refuses QUIT (ADR-0121).
    it("drops a connection still reconnecting instead of quitting it", async () => {
      mockRedisClient.isOpen = true;
      mockRedisClient.isReady = false;

      await disconnectRedis();

      expect(mockRedisClient.quit).not.toHaveBeenCalled();
      expect(mockRedisClient.disconnect).toHaveBeenCalled();
    });

    it("quits connection when redis is open", async () => {
      mockRedisClient.isOpen = true;

      await disconnectRedis();

      expect(mockRedisClient.quit).toHaveBeenCalled();
      expect(loggerMock.info).toHaveBeenCalledWith(
        "[PROCESS] Redis client disconnected.",
      );
    });

    // #433 J64: a Redis that hangs never answers QUIT, and a clean stop waited
    // out its whole deadline on it.
    it("stops waiting on a QUIT that gets no answer", async () => {
      jest.useFakeTimers();
      try {
        mockRedisClient.isOpen = true;
        mockRedisClient.quit.mockReturnValueOnce(new Promise<void>(() => {}));

        const done = disconnectRedis();
        await jest.advanceTimersByTimeAsync(500);
        await done;

        expect(mockRedisClient.unref).toHaveBeenCalled();
        expect(loggerMock.warn).toHaveBeenCalledWith(
          "[PROCESS] Redis did not answer QUIT in time; leaving its connection to the exit.",
        );
        expect(loggerMock.error).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});

jest.mock("@/utils/error-report.js", () => ({ reportError: jest.fn() }));
const { reportError } = jest.requireMock("@/utils/error-report.js") as {
  reportError: jest.Mock;
};

/**
 * The reconnect defect: the error handler used to process.exit(1) on the FIRST error
 * event, so the reconnect strategy could never run a single retry — node-redis emits
 * `error` on every failed attempt, including the first.
 *
 * These load a fresh copy of the module per case, because `isTestEnv` and the
 * exhausted-flag are module-level state captured at import.
 */
describe("redis reconnect + exit behaviour", () => {
  type LoadedClient = {
    reconnectStrategy: (retries: number) => number | Error;
    errorHandler: (err: Error) => void;
    connectHandler: () => void;
    readyHandler: () => void;
    reconnectingHandler: () => void;
    onRedisGivenUp: (handler: () => void) => void;
  };

  const loadClient = (envOverrides: Record<string, unknown>): LoadedClient => {
    let loaded!: LoadedClient;

    jest.isolateModules(() => {
      const envModule = jest.requireMock("@/config/envManager.js") as {
        env: Record<string, unknown>;
      };
      Object.assign(envModule.env, envOverrides);

      const redisMock = jest.requireMock("redis") as {
        __mockClient: { on: jest.Mock };
        __captured: {
          config?: {
            socket?: { reconnectStrategy?: (r: number) => number | Error };
          };
        };
      };
      redisMock.__mockClient.on.mockClear();

      // Importing registers the handlers and hands the config to createClient.
      const client = require("@/utils/redis-client.js") as {
        onRedisGivenUp: (handler: () => void) => void;
      };

      const calls = redisMock.__mockClient.on.mock.calls as [
        string,
        (...a: never[]) => void,
      ][];
      const byEvent = new Map(
        calls.map(([event, handler]) => [event, handler]),
      );

      loaded = {
        reconnectStrategy:
          redisMock.__captured.config!.socket!.reconnectStrategy!,
        errorHandler: byEvent.get("error") as (err: Error) => void,
        connectHandler: byEvent.get("connect") as () => void,
        readyHandler: byEvent.get("ready") as () => void,
        reconnectingHandler: byEvent.get("reconnecting") as () => void,
        onRedisGivenUp: client.onRedisGivenUp,
      };
    });

    return loaded;
  };

  const PRODUCTION = { NODE_ENV: "production", REDIS_REQUIRED: true };
  let exitSpy: jest.SpiedFunction<typeof process.exit>;

  beforeEach(() => {
    jest.clearAllMocks();
    exitSpy = jest
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    // Restore the shared env mock for the suites above.
    const envModule = jest.requireMock("@/config/envManager.js") as {
      env: Record<string, unknown>;
    };
    Object.assign(envModule.env, { NODE_ENV: "test", REDIS_REQUIRED: false });
  });

  it("schedules another attempt while the retry budget remains", () => {
    const { reconnectStrategy } = loadClient(PRODUCTION);

    expect(reconnectStrategy(0)).toBe(0);
    expect(reconnectStrategy(5)).toBe(250);
    // The 2000ms cap is only reached at attempt 40, beyond the 35-attempt budget,
    // so the largest delay actually used is 34 * 50 = 1700ms.
    expect(reconnectStrategy(34)).toBe(1700);
  });

  it("returns an Error once the retry budget is exhausted", () => {
    const { reconnectStrategy, onRedisGivenUp } = loadClient(PRODUCTION);
    onRedisGivenUp(jest.fn());

    const result = reconnectStrategy(35);
    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toMatch(/unreachable after 35 attempts/);
  });

  it("does NOT exit on a transient error — the whole point of the fix", async () => {
    const { errorHandler } = loadClient(PRODUCTION);

    errorHandler(new Error("ECONNREFUSED"));
    await Promise.resolve();

    expect(exitSpy).not.toHaveBeenCalled();
    expect(loggerMock.error).toHaveBeenCalled();
  });

  // #319 Y67: giving up goes through the process's own shutdown, which drains,
  // flushes and exits within its deadline; this module never exits by itself.
  it("hands an exhausted, required Redis to the process's handler", async () => {
    const { reconnectStrategy, errorHandler, onRedisGivenUp } =
      loadClient(PRODUCTION);
    const givenUp = jest.fn();
    onRedisGivenUp(givenUp);

    reconnectStrategy(35); // exhaust the budget
    errorHandler(new Error("ECONNREFUSED"));
    await Promise.resolve();
    await Promise.resolve();

    expect(givenUp).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  // #376 (the rest of audit 2026-11-14 Y62): the process stopped, and only stdout said why.
  it("reports giving up to Sentry once, before the process's handler runs", () => {
    const { reconnectStrategy, errorHandler, onRedisGivenUp } =
      loadClient(PRODUCTION);
    const reportedBefore: number[] = [];
    onRedisGivenUp(() => reportedBefore.push(reportError.mock.calls.length));

    errorHandler(new Error("ECONNREFUSED"));
    expect(reportError).not.toHaveBeenCalled();

    const cause = new Error("ECONNREFUSED");
    reconnectStrategy(35);
    errorHandler(cause);
    errorHandler(new Error("Redis unreachable after 35 attempts (~30s)"));

    expect(reportedBefore[0]).toBe(1);
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ cause }),
      { reason: "redis-given-up" },
    );
  });

  it("reports nothing when a Redis that is not required stays away", () => {
    const { reconnectStrategy, errorHandler } = loadClient({
      ...PRODUCTION,
      REDIS_REQUIRED: false,
    });

    reconnectStrategy(35);
    errorHandler(new Error("ECONNREFUSED"));

    expect(reportError).not.toHaveBeenCalled();
  });

  // #447 H62, ADR-0142: the job worker registers no handler. It needs no Redis to send an email, so
  // an outage neither stops it nor leaves it with a client that never reconnects.
  it("keeps retrying a required Redis in a process that registered no handler", async () => {
    const { reconnectStrategy, errorHandler } = loadClient(PRODUCTION);

    expect(reconnectStrategy(35)).toBe(5000);
    errorHandler(new Error("ECONNREFUSED"));
    errorHandler(new Error("ECONNREFUSED"));
    await Promise.resolve();

    expect(exitSpy).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
    expect(loggerMock.error).not.toHaveBeenCalled();
    expect(loggerMock.warn).toHaveBeenCalledTimes(1);
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "continuing without Redis and retrying every 5 s",
      ),
      expect.objectContaining({ err: expect.any(Error) }),
    );
  });

  // #430, ADR-0122: a Redis that is not required is never given up on, so the
  // process recovers on its own once Redis is back, without a restart.
  const NOT_REQUIRED = { NODE_ENV: "production", REDIS_REQUIRED: false };

  it("keeps retrying a Redis that is not required, every 5 s past the budget", () => {
    const { reconnectStrategy } = loadClient(NOT_REQUIRED);

    expect(reconnectStrategy(34)).toBe(1700);
    expect(reconnectStrategy(35)).toBe(5000);
    expect(reconnectStrategy(500)).toBe(5000);
  });

  // The API registers its shutdown whatever REDIS_REQUIRED says.
  it("never stops a process over a Redis that is not required", () => {
    const { reconnectStrategy, errorHandler, onRedisGivenUp } =
      loadClient(NOT_REQUIRED);
    const givenUp = jest.fn();
    onRedisGivenUp(givenUp);

    expect(reconnectStrategy(35)).toBe(5000);
    errorHandler(new Error("ECONNREFUSED"));

    expect(givenUp).not.toHaveBeenCalled();
  });

  it("logs the outage once past the budget, and no error line per attempt", async () => {
    const { reconnectStrategy, errorHandler } = loadClient(NOT_REQUIRED);

    reconnectStrategy(35);
    for (let i = 0; i < 20; i += 1) {
      errorHandler(new Error("ECONNREFUSED"));
    }
    await Promise.resolve();

    expect(exitSpy).not.toHaveBeenCalled();
    expect(loggerMock.error).not.toHaveBeenCalled();
    expect(loggerMock.warn).toHaveBeenCalledTimes(1);
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "continuing without Redis and retrying every 5 s",
      ),
      expect.objectContaining({ err: expect.any(Error) }),
    );
  });

  it("logs no reconnect attempt past the budget, and each one within it", () => {
    const { reconnectStrategy, errorHandler, reconnectingHandler } =
      loadClient(NOT_REQUIRED);

    reconnectingHandler();
    expect(loggerMock.warn).toHaveBeenCalledTimes(1);

    reconnectStrategy(35);
    errorHandler(new Error("ECONNREFUSED"));
    loggerMock.warn.mockClear();
    for (let i = 0; i < 10; i += 1) reconnectingHandler();

    expect(loggerMock.warn).not.toHaveBeenCalled();
  });

  it("logs each attempt's error within the budget, as before", () => {
    const { errorHandler } = loadClient(NOT_REQUIRED);

    errorHandler(new Error("ECONNREFUSED"));
    errorHandler(new Error("ECONNREFUSED"));

    expect(loggerMock.error).toHaveBeenCalledTimes(2);
    expect(loggerMock.warn).not.toHaveBeenCalled();
  });

  it("logs the next outage once again after a reconnect", () => {
    const { reconnectStrategy, errorHandler, readyHandler } =
      loadClient(NOT_REQUIRED);

    reconnectStrategy(35);
    errorHandler(new Error("ECONNREFUSED"));
    readyHandler();
    reconnectStrategy(35);
    errorHandler(new Error("ECONNREFUSED"));
    errorHandler(new Error("ECONNREFUSED"));

    const outages = loggerMock.warn.mock.calls.filter(([message]) =>
      String(message).includes("continuing without Redis"),
    );
    expect(outages).toHaveLength(2);
  });

  it("keeps the outage quiet when a connect fails before the client is ready", () => {
    const { reconnectStrategy, errorHandler, connectHandler } =
      loadClient(NOT_REQUIRED);

    reconnectStrategy(35);
    errorHandler(new Error("ECONNREFUSED"));
    // A wrong password: the socket opens, then authentication fails.
    for (let i = 0; i < 5; i += 1) {
      connectHandler();
      reconnectStrategy(36 + i);
      errorHandler(new Error("WRONGPASS"));
    }

    const outages = loggerMock.warn.mock.calls.filter(([message]) =>
      String(message).includes("continuing without Redis"),
    );
    expect(outages).toHaveLength(1);
    expect(loggerMock.error).not.toHaveBeenCalled();
  });

  it("gives up on a required Redis that connects but never becomes ready", async () => {
    const { reconnectStrategy, errorHandler, connectHandler, onRedisGivenUp } =
      loadClient(PRODUCTION);
    const givenUp = jest.fn();
    onRedisGivenUp(givenUp);

    connectHandler();
    expect(reconnectStrategy(35)).toBeInstanceOf(Error);
    errorHandler(new Error("WRONGPASS"));
    await Promise.resolve();

    expect(givenUp).toHaveBeenCalledTimes(1);
  });

  it("logs every reconnect attempt and error of a required Redis", () => {
    const {
      reconnectStrategy,
      errorHandler,
      reconnectingHandler,
      onRedisGivenUp,
    } = loadClient(PRODUCTION);
    onRedisGivenUp(jest.fn());

    reconnectStrategy(35);
    errorHandler(new Error("ECONNREFUSED"));
    reconnectingHandler();
    reconnectingHandler();

    expect(loggerMock.error).toHaveBeenCalledWith(
      "[REDIS - ERROR] Redis Connection Error:",
      expect.any(Error),
    );
    expect(
      loggerMock.warn.mock.calls.filter(([message]) =>
        String(message).includes("Reconnecting"),
      ),
    ).toHaveLength(2);
  });

  it("never exits in the test environment, whatever the flags", async () => {
    const { reconnectStrategy, errorHandler } = loadClient({
      NODE_ENV: "test",
      REDIS_REQUIRED: true,
    });

    reconnectStrategy(35);
    errorHandler(new Error("ECONNREFUSED"));
    await Promise.resolve();

    expect(exitSpy).not.toHaveBeenCalled();
  });

  // A connect is only the socket opening; the budget resets once the client is
  // ready, past authentication (#430 review).
  it("a client that is ready again gets a fresh budget for a later outage", () => {
    const { reconnectStrategy, readyHandler, errorHandler, onRedisGivenUp } =
      loadClient(PRODUCTION);
    onRedisGivenUp(jest.fn());

    expect(reconnectStrategy(35)).toBeInstanceOf(Error);
    readyHandler();
    errorHandler(new Error("ECONNREFUSED"));
    expect(loggerMock.warn).not.toHaveBeenCalled();
    expect(loggerMock.error).toHaveBeenCalledTimes(1);
    // budget reset — a fresh outage gets the full window again
    expect(reconnectStrategy(5)).toBe(250);
  });
});
