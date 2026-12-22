import { describe, beforeEach, it, expect, jest } from "@jest/globals";
import express, { type Response } from "express";
import request from "../../../helpers/request.js";
import { cacheMiddleware } from "@/shared/middleware/cache.js";
import { sendError } from "@/shared/utils/error-envelope.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
import { cacheEntryName } from "@/utils/cache-entry-name.js";
import type { AuthRequest } from "@/types/request.context.js";

// Stub env + redis + logger so cache middleware behavior can be driven entirely by the test.
jest.mock("@/config/envManager.js", () => ({
  env: { NODE_ENV: "production" },
}));

const { env: envMock } = jest.requireMock("@/config/envManager.js") as {
  env: { NODE_ENV: string };
};

jest.mock("@/utils/redis-client.js", () => ({
  isRedisReady: jest.fn(() => true),
  redisClient: {
    get: jest.fn(),
    setEx: jest.fn(),
  },
}));

const { redisClient, isRedisReady } = jest.requireMock(
  "@/utils/redis-client.js",
) as {
  isRedisReady: jest.MockedFunction<() => boolean>;
  redisClient: {
    get: jest.MockedFunction<(key: string) => Promise<string | null>>;
    setEx: jest.MockedFunction<
      (key: string, ttl: number, payload: string) => Promise<void>
    >;
  };
};

jest.mock("@/utils/logger.js", () => ({
  info: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  // The message and stack helpers, as the real logger has them, unmasked: no database error here.
  loggableErrorMessage: (e: unknown) =>
    e instanceof Error ? e.message : String(e),
  loggableErrorStack: (e: unknown) =>
    e instanceof Error ? e.stack : undefined,
}));

const loggerMock = jest.requireMock("@/utils/logger.js") as Record<
  "info" | "error",
  jest.Mock
>;

type MockResponse = Response & {
  statusCode: number;
  status: jest.Mock;
  json: jest.Mock;
  originalJson: jest.Mock;
};

// Minimal Express response mock that lets us intercept the patched json() method.
const createResponse = (): MockResponse => {
  const res = {
    statusCode: 200,
    status: jest.fn(),
    json: jest.fn(),
    originalJson: jest.fn(),
  } as unknown as MockResponse;
  res.originalJson = res.json;
  res.status.mockImplementation((code) => {
    res.statusCode = code as number;
    return res;
  });
  return res;
};

describe("cacheMiddleware", () => {
  const ttl = 60;
  const authRequest = { user: { id: "user-42" } } as Partial<AuthRequest>;
  const keyGenerator = jest
    .fn<(req: AuthRequest) => string>()
    .mockImplementation((req) => `cache:${req.user?.id}`);
  const createCachingMiddleware = () =>
    cacheMiddleware(keyGenerator, ttl, { disableInTest: false });

  beforeEach(() => {
    jest.clearAllMocks();
    envMock.NODE_ENV = "production";
    redisClient.get.mockResolvedValue(null);
    redisClient.setEx.mockResolvedValue();
  });

  // #420, ADR-0121: with Redis down or reconnecting, a request is served
  // uncached at once, with no error line, rather than failing a Redis read.
  it("serves uncached, touching nothing, while Redis is not ready", async () => {
    isRedisReady.mockReturnValueOnce(false);
    const res = createResponse();
    const next = jest.fn();

    await createCachingMiddleware()(authRequest as AuthRequest, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(redisClient.get).not.toHaveBeenCalled();
    expect(res.json).toBe(res.originalJson);
    expect(loggerMock.error).not.toHaveBeenCalled();
  });

  it("short-circuits in test environments", async () => {
    envMock.NODE_ENV = "test";
    const next = jest.fn();
    const res = createResponse();

    await cacheMiddleware(keyGenerator, ttl)(
      authRequest as AuthRequest,
      res,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(redisClient.get).not.toHaveBeenCalled();
  });

  it("responds with cached payload when present", async () => {
    const next = jest.fn();
    const res = createResponse();
    const payload = { hello: "cached" };
    redisClient.get.mockResolvedValueOnce(JSON.stringify(payload));

    await createCachingMiddleware()(authRequest as AuthRequest, res, next);

    expect(redisClient.get).toHaveBeenCalledWith("cache:user-42");
    expect(loggerMock.info).toHaveBeenCalledWith(
      `[CACHE] hit ${cacheEntryName("cache:user-42")}`,
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(payload);
    expect(next).not.toHaveBeenCalled();
  });

  it("delegates downstream and stores payload on cache miss", async () => {
    const next = jest.fn();
    const res = createResponse();
    const middleware = createCachingMiddleware();
    const responseBody = { data: "fresh" };

    await middleware(authRequest as AuthRequest, res, next);

    expect(loggerMock.info).toHaveBeenCalledWith(
      `[CACHE] miss ${cacheEntryName("cache:user-42")}`,
    );
    expect(next).toHaveBeenCalledTimes(1);

    await res.json(responseBody);
    await drainBackgroundTasks();

    expect(redisClient.setEx).toHaveBeenCalledWith(
      "cache:user-42",
      ttl,
      JSON.stringify(responseBody),
    );
    expect(res.originalJson).toHaveBeenCalledWith(responseBody);
    expect(loggerMock.info).toHaveBeenCalledWith(
      `[CACHE] stored ${cacheEntryName("cache:user-42")} (TTL: 60s)`,
    );
  });

  // #434 J62: a Redis that refuses writes. The store is the cache module's,
  // which logs the failure once and never throws (ADR-0123).
  it("still answers when the store fails, with no error line", async () => {
    const next = jest.fn();
    const res = createResponse();
    redisClient.setEx.mockRejectedValueOnce(new Error("MISCONF"));

    await createCachingMiddleware()(authRequest as AuthRequest, res, next);
    await res.json({ data: "value" });
    await drainBackgroundTasks();

    expect(res.originalJson).toHaveBeenCalledWith({ data: "value" });
    expect(loggerMock.error).not.toHaveBeenCalled();
  });

  // #433 J60, #434 J62: a failed read is a miss, served from the handler.
  it("serves uncached when the cache read fails", async () => {
    const next = jest.fn();
    const res = createResponse();
    redisClient.get.mockRejectedValueOnce(new Error("redis down"));

    await createCachingMiddleware()(authRequest as AuthRequest, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(loggerMock.error).not.toHaveBeenCalled();
    expect(loggerMock.info).toHaveBeenCalledWith(
      `[CACHE] miss ${cacheEntryName("cache:user-42")}`,
    );
  });

  // Audit S1 (2026-10-03): the wrapper stored whatever reached res.json, and
  // sendError writes error bodies through the same res.json. A 404 was stored
  // and then replayed as a 200 until the key expired.
  it.each([201, 204, 304, 400, 403, 404, 429, 500, 503])(
    "does not store a %i response",
    async (statusCode) => {
      const res = createResponse();

      await createCachingMiddleware()(
        authRequest as AuthRequest,
        res,
        jest.fn(),
      );
      res.status(statusCode).json({ status: "fail", message: "nope" });
      await drainBackgroundTasks();

      expect(redisClient.setEx).not.toHaveBeenCalled();
      expect(res.originalJson).toHaveBeenCalledWith({
        status: "fail",
        message: "nope",
      });
    },
  );

  describe("through a real Express app", () => {
    const store = new Map<string, string>();
    const buildApp = (handler: express.RequestHandler) => {
      const app = express();
      app.get(
        "/thing",
        cacheMiddleware(() => "cache:thing", ttl),
        handler,
      );
      return app;
    };

    beforeEach(() => {
      store.clear();
      redisClient.get.mockImplementation(async (key) => store.get(key) ?? null);
      redisClient.setEx.mockImplementation(async (key, _ttl, payload) => {
        store.set(key, payload);
      });
    });

    it("answers an error the same way every time", async () => {
      const handler = jest.fn<express.RequestHandler>((_req, res) => {
        sendError(res, 404, "Metric not found");
      });
      const app = buildApp(handler);

      for (const _attempt of [1, 2, 3]) {
        const response = await request(app).get("/thing");
        await drainBackgroundTasks();

        expect(response.status).toBe(404);
        expect(response.body).toStrictEqual({
          status: "fail",
          message: "Metric not found",
        });
      }
      expect(handler).toHaveBeenCalledTimes(3);
      expect(store.size).toBe(0);
    });

    it("stops answering from the handler once a 200 is stored", async () => {
      const handler = jest.fn<express.RequestHandler>((_req, res) => {
        res.status(200).json({ status: "success", data: { id: 1 } });
      });
      const app = buildApp(handler);

      const first = await request(app).get("/thing");
      await drainBackgroundTasks();
      const second = await request(app).get("/thing");

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(second.body).toStrictEqual(first.body);
      expect(handler).toHaveBeenCalledTimes(1);
    });
  });
});
