import { cursorCacheNamespace } from "@/shared/cache/keys.js";

export const METRIC_LOG_CURSOR_FEATURE = "metric-logs";
// 4: the key is built from the validated query, and string segments are encoded
// (query-values-mean-what-they-say D-03, D-04); a v3 entry is never read.
export const METRIC_LOG_CURSOR_VERSION = 4;

/** Every list page of the user's logs in the organization, whatever metric it filtered by. */
export const metricLogListPattern = (
  userId: string,
  organizationId: string,
): string =>
  `${cursorCacheNamespace(METRIC_LOG_CURSOR_FEATURE, "*")}:${userId}:org:${organizationId}:*`;

/** Every cached range of the metric's stats and of "all" (metric-log-stats-in-sql D-03). */
export const metricLogStatsPatterns = (
  organizationId: string,
  userId: string,
  metricId: string,
): string[] =>
  [metricId, "all"].map(
    (of) => `logStats:${organizationId}:${userId}:m:${of}:*`,
  );

/**
 * Entries of `GET /metric-logs/:id?metricId=`. The key names the log and the metric it was
 * read under (query-values-mean-what-they-say D-05): `"*"` for either is every one.
 */
export const metricLogEntryKey = (
  organizationId: string,
  userId: string,
  logId: string,
  metricId: string,
): string => `log:${organizationId}:${userId}:${logId}:m:${metricId}`;
