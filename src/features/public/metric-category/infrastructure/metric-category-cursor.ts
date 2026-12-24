import { defineListCursor, sortField } from "@/shared/utils/list-cursor.js";

/** The sorts `GET /metric-categories` takes; its query schema's enum. */
export const METRIC_CATEGORY_LIST_SORTS = [
  "createdAt",
  "-createdAt",
  "updatedAt",
  "-updatedAt",
  "name",
  "-name",
  "metricCount",
  "-metricCount",
] as const;

/** The `after` of `GET /metric-categories` (ADR-0112). */
export const metricCategoryCursor = defineListCursor({
  sorts: METRIC_CATEGORY_LIST_SORTS,
  fields: {
    createdAt: "date",
    updatedAt: "date",
    nameLower: "string",
    metricCount: "number",
  },
  keyOf: (sort) => {
    const field = sortField(sort);
    return field === "name"
      ? "nameLower"
      : (field as "createdAt" | "updatedAt" | "metricCount");
  },
});
