/** The platform's health checks: kept out of the access log, the traces and the metrics. */
const PROBE_PATHS: ReadonlySet<string> = new Set([
  "/api/v1/health",
  "/api/v1/ready",
]);

/** Whether a request's URL is a health check's, whatever its query string. */
export const isProbePath = (url: string | undefined): boolean =>
  PROBE_PATHS.has(url?.split("?")[0] ?? "");
