/**
 * #420 (K61 of the dated run of 2026-12-16), ADR-0121. A limiter's store counts
 * in Redis while its client is ready, and in memory, at once, while it is not:
 * down from boot, or lost mid-run. Before, a limited request waited on the
 * client's offline queue for about 25 s and answered 500, and with Redis down
 * from boot rate-limit-redis's script load rejected unhandled and stopped the API.
 */
import net from "node:net";
import { createClient } from "redis";
import { env } from "@/config/envManager.js";
import { redisClient } from "@/utils/redis-client.js";
import { redisReady } from "../helpers/redis-ready.js";
import {
  RedisOrMemoryStore,
  StoreMode,
} from "@/shared/middleware/rate-limiter.js";

const describeRedis = env.ENABLE_REDIS_INTEGRATION ? describe : describe.skip;

const WINDOW_MS = 60_000;
/** Well under the ~25 s a request waited before the fix. */
const PROMPT_MS = 1_000;

type Client = ReturnType<typeof createClient>;

const untilReady = async (client: Client) => {
  if (!client.isReady) {
    await new Promise<void>((resolve) => client.once("ready", () => resolve()));
  }
};

/**
 * Closes a client that may be reconnecting. node-redis 4's `disconnect()`
 * destroys only the socket the client holds: a connect still in flight
 * completes afterwards and leaves an open socket on a closed client, which
 * keeps Jest from exiting. So a client to a live Redis is let finish first.
 */
const closeAfterReconnect = async (client: Client) => {
  if (client.isOpen && !client.isReady) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      untilReady(client),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5_000);
      }),
    ]);
    clearTimeout(timer);
  }
  await client.disconnect().catch(() => undefined);
};

/** A store over `client`, with a mode of its own so logs do not cross tests. */
const storeOver = (client: Client | typeof redisClient, name: string) => {
  const store = new RedisOrMemoryStore(name, client, new StoreMode());
  store.init({ windowMs: WINDOW_MS } as never);
  return store;
};

/** A client to this run's Redis, as `redis-client.ts` builds one. */
const clientToTestRedis = (reconnectDelayMs: number): Client => {
  const reconnectStrategy = () => reconnectDelayMs;
  return createClient(
    env.REDIS_URL
      ? {
          url: env.REDIS_URL,
          disableOfflineQueue: true,
          socket: { reconnectStrategy },
        }
      : {
          disableOfflineQueue: true,
          socket: {
            host: env.REDIS_HOST || "127.0.0.1",
            port: Number(env.REDIS_PORT) || 6379,
            reconnectStrategy,
          },
          ...(env.REDIS_PASSWORD && { password: env.REDIS_PASSWORD }),
        },
  );
};

/** A local port nothing listens on. */
const closedPort = async (): Promise<number> => {
  const server = net.createServer();
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
};

const timed = async <T>(run: () => Promise<T>) => {
  const start = Date.now();
  const value = await run();
  return { value, ms: Date.now() - start };
};

describeRedis("a rate limiter while Redis is down (#420, ADR-0121)", () => {
  beforeAll(redisReady);

  beforeEach(async () => {
    await redisClient.flushDb();
  });

  afterAll(async () => {
    if (redisClient.isReady) await redisClient.flushDb();
  });

  it("counts in Redis under its own prefix, with the window as the key's TTL", async () => {
    const store = storeOver(redisClient, "outage-ready");

    const hits = [];
    for (let i = 0; i < 3; i += 1) {
      hits.push((await store.increment("203.0.113.9")).totalHits);
    }

    expect(hits).toEqual([1, 2, 3]);
    expect(await redisClient.get("rl:outage-ready:203.0.113.9")).toBe("3");
    const ttl = await redisClient.pTTL("rl:outage-ready:203.0.113.9");
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(WINDOW_MS);
  });

  // Building the store sent nothing, so nothing could reject unhandled: the
  // unit test proves that, and the live check of the plan ran the API itself.
  it("counts in memory at once when Redis is down from boot", async () => {
    const dead = createClient({
      socket: {
        host: "127.0.0.1",
        port: await closedPort(),
        reconnectStrategy: () => 100,
      },
      disableOfflineQueue: true,
    });
    // Reconnecting, as the API's client is with Redis down from boot: open, not
    // ready. Its errors are its own to report.
    dead.on("error", () => undefined);
    void dead.connect().catch(() => undefined);
    try {
      const store = storeOver(dead, "outage-boot");

      const { value: hits, ms } = await timed(async () => {
        const counted = [];
        for (let i = 0; i < 3; i += 1) {
          counted.push((await store.increment("203.0.113.9")).totalHits);
        }
        return counted;
      });

      expect(dead.isOpen).toBe(true);
      expect(dead.isReady).toBe(false);
      expect(hits).toEqual([1, 2, 3]);
      expect(ms).toBeLessThan(PROMPT_MS);
    } finally {
      await dead.disconnect().catch(() => undefined);
    }
  });

  it("counts in memory at once when its connection is lost mid-run", async () => {
    // The first reconnect attempt starts at once; the client is not ready
    // until it completes, which is the window the next call lands in.
    const client = clientToTestRedis(3_000);
    client.on("error", () => undefined);
    await client.connect();
    await untilReady(client);
    try {
      const store = storeOver(client, "outage-lost");

      expect((await store.increment("user:u-1")).totalHits).toBe(1);
      expect(await redisClient.get("rl:outage-lost:user:u-1")).toBe("1");

      const lost = new Promise<void>((resolve) =>
        client.once("reconnecting", () => resolve()),
      );
      await redisClient.clientKill({
        filter: "ID",
        id: await client.clientId(),
      } as never);
      await lost;

      const { value, ms } = await timed(() => store.increment("user:u-1"));

      expect(client.isReady).toBe(false);
      expect(value.totalHits).toBe(1); // a fresh count, in memory
      expect(ms).toBeLessThan(PROMPT_MS);
      // Nothing reached Redis while the client was down.
      expect(await redisClient.get("rl:outage-lost:user:u-1")).toBe("1");
    } finally {
      await closeAfterReconnect(client);
    }
  });
});
