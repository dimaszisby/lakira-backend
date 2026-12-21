import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import {
  disconnectRedis,
  isRedisReady,
  invalidateCache,
  invalidateCacheByPattern,
} from "@/utils/redis-client.js";
import { cacheEntryName } from "@/utils/cache-entry-name.js";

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

  describe("invalidateCache", () => {
    it("skips deletion when redis is not ready", async () => {
      mockRedisClient.isReady = false;

      await invalidateCache("metrics:user-1");

      expect(mockRedisClient.del).not.toHaveBeenCalled();
    });

    it("deletes cache keys and logs when redis is open", async () => {
      await invalidateCache("metrics:user-1");

      expect(mockRedisClient.del).toHaveBeenCalledWith("metrics:user-1");
      expect(loggerMock.info).toHaveBeenCalledWith(
        `[CACHE] invalidated ${cacheEntryName("metrics:user-1")}`,
      );
    });
  });

  describe("invalidateCacheByPattern", () => {
    it("skips scanning while redis reconnects", async () => {
      // Open but not ready: the outage #420 found, where every caller waited.
      mockRedisClient.isReady = false;

      await invalidateCacheByPattern("metrics:user-1:*");

      expect(mockRedisClient.scan).not.toHaveBeenCalled();
    });

    it("scans through keys and deletes matches", async () => {
      mockRedisClient.scan
        .mockResolvedValueOnce({ cursor: 1, keys: ["k1", "k2"] })
        .mockResolvedValueOnce({ cursor: 0, keys: [] as string[] });

      await invalidateCacheByPattern("metrics:user-1:*");

      expect(mockRedisClient.scan).toHaveBeenNthCalledWith(1, 0, {
        MATCH: "metrics:user-1:*",
        COUNT: 1000,
      });
      expect(mockRedisClient.scan).toHaveBeenNthCalledWith(2, 1, {
        MATCH: "metrics:user-1:*",
        COUNT: 1000,
      });
      expect(mockRedisClient.del).toHaveBeenCalledWith(["k1", "k2"]);
      // Kit v6-small-items (audit V6): one line for the whole scan, not one
      // per page.
      const name = cacheEntryName("metrics:user-1:*");
      expect(loggerMock.info).toHaveBeenCalledTimes(1);
      expect(loggerMock.info).toHaveBeenCalledWith(
        `[CACHE] invalidated 2 entries matching ${name}`,
      );
    });

    it("logs one line with the total across pages", async () => {
      mockRedisClient.scan
        .mockResolvedValueOnce({ cursor: 7, keys: ["k1"] })
        .mockResolvedValueOnce({ cursor: 3, keys: [] as string[] })
        .mockResolvedValueOnce({ cursor: 0, keys: ["k2", "k3"] });

      await invalidateCacheByPattern("metrics:user-1:*");

      expect(mockRedisClient.del).toHaveBeenCalledTimes(2);
      expect(loggerMock.info).toHaveBeenCalledTimes(1);
      expect(loggerMock.info).toHaveBeenCalledWith(
        `[CACHE] invalidated 3 entries matching ${cacheEntryName("metrics:user-1:*")}`,
      );
    });

    it("logs one line when nothing matches", async () => {
      mockRedisClient.scan
        .mockResolvedValueOnce({ cursor: 4, keys: [] as string[] })
        .mockResolvedValueOnce({ cursor: 0, keys: [] as string[] });

      await invalidateCacheByPattern("metrics:user-1:*");

      expect(mockRedisClient.del).not.toHaveBeenCalled();
      expect(loggerMock.info).toHaveBeenCalledTimes(1);
      expect(loggerMock.info).toHaveBeenCalledWith(
        `[CACHE] no entries matching ${cacheEntryName("metrics:user-1:*")}`,
      );
    });

    // Kit log-redaction-coverage, D-08. A cursor key holds the user's search
    // text, and the deleted keys used to be handed to the logger as a list.
    it("logs how many keys it deleted, never the keys or the pattern", async () => {
      const key = "cursor:metrics:v3:user-1:org:org-1:q:victim@example.com";
      const pattern = "cursor:metrics:v*:user-1:org:org-1:*";
      mockRedisClient.scan.mockResolvedValueOnce({ cursor: 0, keys: [key] });

      await invalidateCacheByPattern(pattern);
      await invalidateCache(key);

      expect(mockRedisClient.del).toHaveBeenCalledWith([key]);
      expect(mockRedisClient.del).toHaveBeenCalledWith(key);
      expect(loggerMock.info).toHaveBeenCalledTimes(2);
      for (const call of loggerMock.info.mock.calls) {
        expect(call).toHaveLength(1);
        expect(call[0]).not.toContain("victim@example.com");
        expect(call[0]).not.toContain("user-1");
      }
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
  });
});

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
    const { reconnectStrategy } = loadClient(PRODUCTION);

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

  // The email worker uses no Redis and registers no handler: an outage leaves it
  // running.
  it("keeps a process that registered no handler running", async () => {
    const { reconnectStrategy, errorHandler } = loadClient(PRODUCTION);

    reconnectStrategy(35);
    errorHandler(new Error("ECONNREFUSED"));
    await Promise.resolve();
    await Promise.resolve();

    expect(exitSpy).not.toHaveBeenCalled();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.stringContaining("keeps running"),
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
    const { reconnectStrategy, errorHandler, reconnectingHandler } =
      loadClient(PRODUCTION);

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
    const { reconnectStrategy, readyHandler, errorHandler } =
      loadClient(PRODUCTION);

    expect(reconnectStrategy(35)).toBeInstanceOf(Error);
    readyHandler();
    errorHandler(new Error("ECONNREFUSED"));
    expect(loggerMock.warn).not.toHaveBeenCalled();
    expect(loggerMock.error).toHaveBeenCalledTimes(1);
    // budget reset — a fresh outage gets the full window again
    expect(reconnectStrategy(5)).toBe(250);
  });
});
