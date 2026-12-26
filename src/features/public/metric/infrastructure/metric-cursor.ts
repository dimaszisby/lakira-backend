import { defineListCursor, sortField } from "@/shared/utils/list-cursor.js";

/** The sorts `GET /metrics` takes; its query schema's enum. */
export const METRIC_LIST_SORTS = [
  "createdAt",
  "-createdAt",
  "updatedAt",
  "-updatedAt",
  "name",
  "-name",
  "logCount",
  "-logCount",
] as const;

/**
 * The `after` of `GET /metrics` (ADR-0112). It carries every field, whatever
 * the sort; the sort's own must be there.
 */
export const metricCursor = defineListCursor({
  sorts: METRIC_LIST_SORTS,
  fields: {
    createdAt: "date",
    updatedAt: "date",
    nameLower: "string",
    logCount: "number",
  },
  keyOf: (sort) => {
    const field = sortField(sort);
    return field === "name"
      ? "nameLower"
      : (field as "createdAt" | "updatedAt" | "logCount");
  },
});
