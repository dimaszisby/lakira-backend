import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  jest,
} from "@jest/globals";
import {
  CacheMode,
  WALK_BUDGET_MS,
  deleteCacheByPattern,
  deleteCacheKey,
  readCache,
  writeCache,
} from "@/shared/cache/redis-cache.js";
import { cacheEntryName } from "@/utils/cache-entry-name.js";

type Fake = {
  isReady: boolean;
  get: jest.Mock<(key: string) => Promise<string | null>>;
  setEx: jest.Mock<
    (key: string, ttl: number, value: string) => Promise<string>
  >;
  del: jest.Mock<(keys: string | string[]) => Promise<number>>;
  scan: jest.Mock<
    (
      cursor: number,
      options: unknown,
    ) => Promise<{ cursor: number; keys: string[] }>
  >;
};

jest.mock("@/utils/redis-client.js", () => {
  const client = {
    isReady: true,
    get: jest.fn(),
    setEx: jest.fn(),
    del: jest.fn(),
    scan: jest.fn(),
  };
  return {
    redisClient: client,
    isRedisReady: () => client.isReady,
  };
});

const { redisClient: client } = jest.requireMock("@/utils/redis-client.js") as {
  redisClient: Fake;
};

jest.mock("@/utils/logger.js", () => {
  const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { __esModule: true, default: log, ...log };
});

const logger = jest.requireMock("@/utils/logger.js") as {
  info: jest.Mock;
  warn: jest.Mock;
  error: jest.Mock;
};

/** A reply that never comes: a Redis that hangs, connected but silent (#433 J60). */
const never = <T>() => new Promise<T>(() => {});

/** What a Redis that refuses writes answers (#434 J62). */
const misconf = () =>
  new Error(
    "MISCONF Redis is configured to save RDB snapshots, but it's currently unable to persist to disk.",
  );

const READS_DOWN = "[CACHE] Redis not answering reads; serving uncached.";
const READS_UP = "[CACHE] Redis answering reads again.";
const STORES_DOWN =
  "[CACHE] Redis not answering or refusing stores; answers are not cached.";
const STORES_UP = "[CACHE] Redis storing again.";
const DELETES_DOWN =
  "[CACHE] Redis not answering or refusing deletes; an entry a failed clear left stays until its TTL.";
const DELETES_UP = "[CACHE] Redis deleting again.";

describe("redis-cache (ADR-0123)", () => {
  let mode: CacheMode;

  beforeEach(() => {
    jest.clearAllMocks();
    mode = new CacheMode();
    client.isReady = true;
    client.get.mockResolvedValue(null);
    client.setEx.mockResolvedValue("OK");
    client.del.mockResolvedValue(1);
    client.scan.mockResolvedValue({ cursor: 0, keys: [] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe("not ready", () => {
    it("sends no command and reports nothing done", async () => {
      client.isReady = false;

      await expect(readCache("k", mode)).resolves.toBeNull();
      await expect(writeCache("k", "v", 60, mode)).resolves.toBe(false);
      await expect(deleteCacheKey("k", mode)).resolves.toBe(false);
      await expect(deleteCacheByPattern("k:*", mode)).resolves.toBe(false);

      expect(client.get).not.toHaveBeenCalled();
      expect(client.setEx).not.toHaveBeenCalled();
      expect(client.del).not.toHaveBeenCalled();
      expect(client.scan).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe("a Redis that hangs (#433 J60)", () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it("reads a miss after the deadline", async () => {
      client.get.mockReturnValue(never());

      const read = readCache("k", mode);
      await jest.advanceTimersByTimeAsync(500);

      await expect(read).resolves.toBeNull();
    });

    it("stores nothing after the deadline", async () => {
      client.setEx.mockReturnValue(never());

      const write = writeCache("k", "v", 60, mode);
      await jest.advanceTimersByTimeAsync(500);

      await expect(write).resolves.toBe(false);
    });

    it("ends a walk whose SCAN gets no answer", async () => {
      client.scan.mockReturnValue(never());

      const walk = deleteCacheByPattern("k:*", mode);
      await jest.advanceTimersByTimeAsync(500);

      await expect(walk).resolves.toBe(false);
      expect(client.del).not.toHaveBeenCalled();
    });

    it("ends a walk whose DEL gets no answer", async () => {
      client.scan.mockResolvedValueOnce({ cursor: 0, keys: ["a"] });
      client.del.mockReturnValue(never());

      const walk = deleteCacheByPattern("k:*", mode);
      await jest.advanceTimersByTimeAsync(500);

      await expect(walk).resolves.toBe(false);
    });

    // The deadline is per round trip; a Redis answering just inside it, page
    // after page, held a write for as many deadlines as there were pages.
    it("ends a walk that runs past its budget", async () => {
      client.scan.mockImplementation(async () => {
        jest.advanceTimersByTime(WALK_BUDGET_MS / 4 + 100);
        return { cursor: 1, keys: [] };
      });

      await expect(deleteCacheByPattern("k:*", mode)).resolves.toBe(false);

      expect(client.scan).toHaveBeenCalledTimes(4);
      expect(logger.warn).toHaveBeenCalledWith(
        DELETES_DOWN,
        expect.objectContaining({ op: "scan", reason: "budget" }),
      );
    });

    // #447 H63: past the first missed deadline Redis gets a short one, but not for a clear. One
    // given up early leaves an old entry showing until its TTL.
    it("gives a clear the whole deadline when Redis is already silent", async () => {
      client.get.mockReturnValue(never());
      client.del.mockReturnValue(never());
      client.scan.mockReturnValue(never());
      const first = readCache("k", mode);
      await jest.advanceTimersByTimeAsync(500);
      await first;

      const settled: string[] = [];
      void readCache("k", mode).then(() => settled.push("read"));
      void deleteCacheKey("k", mode).then(() => settled.push("delete"));
      void deleteCacheByPattern("k:*", mode).then(() => settled.push("walk"));

      await jest.advanceTimersByTimeAsync(499);
      expect(settled).toEqual(["read"]);
      await jest.advanceTimersByTimeAsync(1);
      expect(settled.sort()).toEqual(["delete", "read", "walk"]);
    });

    it("deletes nothing after the deadline", async () => {
      client.del.mockReturnValue(never());

      const del = deleteCacheKey("k", mode);
      await jest.advanceTimersByTimeAsync(500);

      await expect(del).resolves.toBe(false);
    });
  });

  describe("a Redis that refuses writes (#434 J62)", () => {
    it("never throws, whatever the command", async () => {
      client.get.mockRejectedValue(misconf());
      client.setEx.mockRejectedValue(misconf());
      client.del.mockRejectedValue(misconf());
      client.scan.mockResolvedValueOnce({ cursor: 0, keys: ["a"] });

      await expect(readCache("k", mode)).resolves.toBeNull();
      await expect(writeCache("k", "v", 60, mode)).resolves.toBe(false);
      await expect(deleteCacheKey("k", mode)).resolves.toBe(false);
      await expect(deleteCacheByPattern("k:*", mode)).resolves.toBe(false);
    });

    it("never throws on a command that throws before it is sent", async () => {
      client.get.mockImplementation(() => {
        throw new Error("The client is closed");
      });

      await expect(readCache("k", mode)).resolves.toBeNull();
    });
  });

  describe("logging, once each way (AC-6)", () => {
    it("warns once over many failures, then logs the recovery once", async () => {
      client.get.mockRejectedValue(misconf());
      for (let i = 0; i < 5; i++) await readCache(`k${i}`, mode);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        READS_DOWN,
        expect.objectContaining({ op: "read", entry: cacheEntryName("k0") }),
      );
      expect(logger.error).not.toHaveBeenCalled();

      client.get.mockResolvedValue("v");
      for (let i = 0; i < 3; i++) await readCache("k", mode);

      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(READS_UP);

      client.get.mockRejectedValue(misconf());
      await readCache("k", mode);
      expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    // The live check of #433: one switch for every call logged a recovery on
    // each read and a warning on each store while Redis refused writes.
    it("does not flap while reads answer and writes are refused", async () => {
      client.get.mockResolvedValue("v");
      client.setEx.mockRejectedValue(misconf());
      client.del.mockRejectedValue(misconf());

      for (let i = 0; i < 4; i++) {
        await readCache("k", mode);
        await writeCache("k", "v", 60, mode);
        await deleteCacheKey("k", mode);
      }

      expect(logger.warn.mock.calls.map(([line]) => line)).toEqual([
        STORES_DOWN,
        DELETES_DOWN,
      ]);
      expect(logger.info).not.toHaveBeenCalledWith(READS_UP);

      client.setEx.mockResolvedValue("OK");
      await writeCache("k", "v", 60, mode);
      expect(logger.info).toHaveBeenCalledWith(STORES_UP);
      expect(logger.info).not.toHaveBeenCalledWith(DELETES_UP);
    });

    // Out of memory Redis refuses a store and takes a delete, which frees
    // memory: a switch for both flapped between the two.
    it("does not flap while stores are refused and deletes answer", async () => {
      client.setEx.mockRejectedValue(new Error("OOM command not allowed"));

      for (let i = 0; i < 4; i++) {
        await writeCache("k", "v", 60, mode);
        await deleteCacheKey("k", mode);
      }

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        STORES_DOWN,
        expect.objectContaining({ op: "write" }),
      );
      expect(logger.info).not.toHaveBeenCalledWith(STORES_UP);
    });

    // A SCAN is part of a clear (#433 review). On the read switch, a slow SCAN
    // said reads were failing while GET answered, and the next GET ended it.
    it("counts a failed SCAN as a failed clear, not a failed read", async () => {
      client.get.mockResolvedValue("v");
      client.scan.mockRejectedValue(new Error("timeout"));

      for (let i = 0; i < 3; i++) {
        await deleteCacheByPattern("k:*", mode);
        await readCache("k", mode);
      }

      expect(logger.warn.mock.calls.map(([line]) => line)).toEqual([
        DELETES_DOWN,
      ]);
      expect(logger.info).not.toHaveBeenCalledWith(READS_UP);
      expect(logger.info).not.toHaveBeenCalledWith(DELETES_UP);
    });

    // A SCAN that answers ends nothing: on the delete switch it ended the
    // episode of a DEL Redis refused, once a walk.
    it("does not flap while SCAN answers and DEL is refused", async () => {
      client.scan.mockResolvedValue({ cursor: 0, keys: ["a"] });
      client.del.mockRejectedValue(misconf());

      for (let i = 0; i < 3; i++) await deleteCacheByPattern("k:*", mode);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        DELETES_DOWN,
        expect.objectContaining({ op: "delete" }),
      );
      expect(logger.info).not.toHaveBeenCalledWith(DELETES_UP);
    });

    it("names an entry in the warning, never its key", async () => {
      const key = "cursor:metrics:v3:user-1:org:org-1:q:victim@example.com";
      client.get.mockRejectedValue(misconf());

      await readCache(key, mode);

      const meta = logger.warn.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(JSON.stringify(meta.entry)).not.toContain("victim@example.com");
      expect(meta.entry).toBe(cacheEntryName(key));
    });
  });

  describe("read and write", () => {
    it("returns what Redis holds", async () => {
      client.get.mockResolvedValueOnce('{"a":1}');

      await expect(readCache("k", mode)).resolves.toBe('{"a":1}');
    });

    it("stores with the TTL and logs the entry by name", async () => {
      await expect(writeCache("k", "v", 60, mode)).resolves.toBe(true);

      expect(client.setEx).toHaveBeenCalledWith("k", 60, "v");
      expect(logger.info).toHaveBeenCalledWith(
        `[CACHE] stored ${cacheEntryName("k")} (TTL: 60s)`,
      );
    });
  });

  describe("deleteCacheKey", () => {
    it("deletes the key and logs it by name", async () => {
      await expect(deleteCacheKey("metrics:user-1", mode)).resolves.toBe(true);

      expect(client.del).toHaveBeenCalledWith("metrics:user-1");
      expect(logger.info).toHaveBeenCalledWith(
        `[CACHE] invalidated ${cacheEntryName("metrics:user-1")}`,
      );
    });
  });

  describe("deleteCacheByPattern", () => {
    it("scans through keys and deletes matches", async () => {
      client.scan
        .mockResolvedValueOnce({ cursor: 1, keys: ["k1", "k2"] })
        .mockResolvedValueOnce({ cursor: 0, keys: [] });

      await expect(
        deleteCacheByPattern("metrics:user-1:*", mode),
      ).resolves.toBe(true);

      expect(client.scan).toHaveBeenNthCalledWith(1, 0, {
        MATCH: "metrics:user-1:*",
        COUNT: 1000,
      });
      expect(client.scan).toHaveBeenNthCalledWith(2, 1, {
        MATCH: "metrics:user-1:*",
        COUNT: 1000,
      });
      expect(client.del).toHaveBeenCalledWith(["k1", "k2"]);
      // Kit v6-small-items (audit V6): one line for the whole scan.
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        `[CACHE] invalidated 2 entries matching ${cacheEntryName("metrics:user-1:*")}`,
      );
    });

    it("logs one line with the total across pages", async () => {
      client.scan
        .mockResolvedValueOnce({ cursor: 7, keys: ["k1"] })
        .mockResolvedValueOnce({ cursor: 3, keys: [] })
        .mockResolvedValueOnce({ cursor: 0, keys: ["k2", "k3"] });

      await deleteCacheByPattern("metrics:user-1:*", mode);

      expect(client.del).toHaveBeenCalledTimes(2);
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        `[CACHE] invalidated 3 entries matching ${cacheEntryName("metrics:user-1:*")}`,
      );
    });

    // A page that fails mid-walk: the keys before it are gone, the rest stay
    // until their TTL, and nothing claims the walk finished.
    it("stops at a page that fails, after deleting the pages before it", async () => {
      client.scan
        .mockResolvedValueOnce({ cursor: 5, keys: ["k1"] })
        .mockRejectedValueOnce(misconf());

      await expect(deleteCacheByPattern("k:*", mode)).resolves.toBe(false);

      expect(client.del).toHaveBeenCalledTimes(1);
      expect(client.del).toHaveBeenCalledWith(["k1"]);
      expect(logger.info).not.toHaveBeenCalledWith(
        expect.stringContaining("[CACHE] invalidated"),
      );
    });

    it("stops at a DEL that fails mid-walk", async () => {
      client.scan
        .mockResolvedValueOnce({ cursor: 5, keys: ["k1"] })
        .mockResolvedValueOnce({ cursor: 0, keys: ["k2"] });
      client.del.mockResolvedValueOnce(1).mockRejectedValueOnce(misconf());

      await expect(deleteCacheByPattern("k:*", mode)).resolves.toBe(false);

      expect(client.del).toHaveBeenCalledTimes(2);
      expect(logger.info).not.toHaveBeenCalledWith(
        expect.stringContaining("[CACHE] invalidated"),
      );
    });

    it("logs one line when nothing matches", async () => {
      client.scan
        .mockResolvedValueOnce({ cursor: 4, keys: [] })
        .mockResolvedValueOnce({ cursor: 0, keys: [] });

      await deleteCacheByPattern("metrics:user-1:*", mode);

      expect(client.del).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        `[CACHE] no entries matching ${cacheEntryName("metrics:user-1:*")}`,
      );
    });

    // Kit log-redaction-coverage, D-08. A cursor key holds the user's search
    // text, and the deleted keys used to be handed to the logger as a list.
    it("logs how many keys it deleted, never the keys or the pattern", async () => {
      const key = "cursor:metrics:v3:user-1:org:org-1:q:victim@example.com";
      const pattern = "cursor:metrics:v*:user-1:org:org-1:*";
      client.scan.mockResolvedValueOnce({ cursor: 0, keys: [key] });

      await deleteCacheByPattern(pattern, mode);
      await deleteCacheKey(key, mode);

      expect(client.del).toHaveBeenCalledWith([key]);
      expect(client.del).toHaveBeenCalledWith(key);
      expect(logger.info).toHaveBeenCalledTimes(2);
      for (const call of logger.info.mock.calls) {
        expect(call).toHaveLength(1);
        expect(call[0]).not.toContain("victim@example.com");
        expect(call[0]).not.toContain("user-1");
      }
    });
  });
});
