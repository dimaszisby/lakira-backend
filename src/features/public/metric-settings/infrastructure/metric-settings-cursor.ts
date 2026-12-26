import { defineListCursor, sortField } from "@/shared/utils/list-cursor.js";

/** The sorts `GET /metric-settings` takes; its query schema's enum. */
export const METRIC_SETTINGS_LIST_SORTS = [
  "createdAt",
  "-createdAt",
  "updatedAt",
  "-updatedAt",
  "isActive",
  "-isActive",
] as const;

/** The `after` of `GET /metric-settings` (ADR-0112). */
export const metricSettingsCursor = defineListCursor({
  sorts: METRIC_SETTINGS_LIST_SORTS,
  fields: {
    createdAt: "date",
    updatedAt: "date",
    isActive: "boolean",
  },
  keyOf: (sort) => sortField(sort) as "createdAt" | "updatedAt" | "isActive",
});
