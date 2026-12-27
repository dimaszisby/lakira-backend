import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import * as Sentry from "@sentry/node";
import { accessLogMiddleware } from "@/shared/middleware/access-log.js";
import { requestIdMiddleware } from "@/shared/middleware/request-id.js";
import { reportError } from "@/utils/error-report.js";
import logger from "@/utils/logger.js";
import { initSentry } from "@/utils/sentry-init.js";
import { createShutdown } from "@/utils/shutdown.js";

/**
 * The app's own middleware, logger, Sentry and shutdown around two routes, with no database, so
 * telemetry can be tested in the unit suite. Run by telemetry-process.test.ts, never by the app.
 */
initSentry({
  processName: "api",
  integrations: [Sentry.expressIntegration({ shouldHandleError: false })],
});

const app = express();
app.use(requestIdMiddleware);
app.use(accessLogMiddleware);

const things = express.Router();
things.get("/:id", (req, res) => {
  logger.info("inside the handler");
  // A call out, to see what headers go with it.
  http.get(req.get("x-call-out") as string, (answer) => {
    answer.resume();
    answer.on("end", () => res.json({}));
  });
});
things.get("/:id/fail", () => {
  throw new TypeError("no such person@example.com, token S3cret-in-an-error");
});
app.use("/api/v1/things", things);
app.get("/api/v1/health", (_req, res) => {
  res.json({});
});
app.use(
  (
    error: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    reportError(error, {});
    res.status(500).json({});
  },
);

const server = app.listen(0, "127.0.0.1", () => {
  logger.info(`listening on ${(server.address() as AddressInfo).port}.`);
});
const shutdown = createShutdown({
  label: "APP",
  steps: async () => {
    server.closeAllConnections();
    server.close();
  },
});
process.on("SIGTERM", () => void shutdown("SIGTERM"));
