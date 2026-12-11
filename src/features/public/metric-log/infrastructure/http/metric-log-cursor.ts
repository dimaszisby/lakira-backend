import { defineListCursor, sortField } from "@/shared/utils/list-cursor.js";

/** The sorts `GET /metric-logs` takes; its query schema's enum. */
export const METRIC_LOG_LIST_SORTS = [
  "createdAt",
  "-createdAt",
  "updatedAt",
  "-updatedAt",
  "logValue",
  "-logValue",
  "loggedAt",
  "-loggedAt",
] as const;

/** The `after` of `GET /metric-logs` (ADR-0112). */
export const metricLogCursor = defineListCursor({
  sorts: METRIC_LOG_LIST_SORTS,
  fields: {
    createdAt: "date",
    updatedAt: "date",
    loggedAt: "date",
    logValue: "number",
  },
  keyOf: (sort) =>
    sortField(sort) as "createdAt" | "updatedAt" | "loggedAt" | "logValue",
});
