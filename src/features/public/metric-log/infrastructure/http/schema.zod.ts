import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import {
  zLogType,
  zPositiveFloat,
  zUUID,
  zISODateTime,
  zStrictBooleanQuery,
  zListCursor,
  zQueryInteger,
  zQueryNumber,
} from "@/constants/zod/zod-rules.js";
import { z } from "zod";
import {
  metricLogCursor,
  METRIC_LOG_LIST_SORTS,
} from "../metric-log-cursor.js";
import { ZodMessages } from "@/constants/zod/zod-messages.js";
import { METRIC_LOG_VALUE_RULE } from "@/shared/constants/metric-constraints.js";
import { MAX_DUMMY_METRIC_LOGS } from "../../application/use-cases/GenerateDummyMetricLogs.js";

extendZodWithOpenApi(z);

const normalizedSearchParam = z
  .union([z.string(), z.undefined(), z.null()])
  .optional()
  .transform((value) => {
    if (typeof value !== "string") return undefined;
    return value.trim();
  })
  .refine(
    (value) => value === undefined || value.length > 0,
    ZodMessages.common.searchQueryMin,
  );

const zLogValueFilter = zQueryNumber({ min: METRIC_LOG_VALUE_RULE.min });

const filterObject = z
  .object({
    logValue: zLogValueFilter.optional(),
    metricId: zUUID.optional(),
  })
  .partial()
  .strict();

const FilterSchema = z
  .object({
    ["filter[logValue]"]: zLogValueFilter.optional(),
    ["filter[metricId]"]: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      zUUID.optional(),
    ),
    filter: filterObject.optional(),
  })
  .strict();

export const metricLogParams = z.object({
  id: z.string().guid({ message: ZodMessages.metricLog.invalidId }),
});

export const metricLogBody = z.object({
  metricId: zUUID,
  type: zLogType,
  logValue: zPositiveFloat,
  loggedAt: zISODateTime.optional(),
});

export const metricLogUpdateBody = metricLogBody.partial().extend({
  // The use case refuses any metric but the log's own (ADR-0138).
  metricId: zUUID.optional().openapi({
    description:
      "The metric this log belongs to, which an update cannot change: any other is refused with 400. It need not be sent.",
  }),
});

export const listMetricLogsQuery = z.object({
  metricId: zUUID.optional(),
  startDate: zISODateTime.optional(),
  endDate: zISODateTime.optional(),
  sortBy: z.string().optional(),
  order: z.enum(["asc", "desc"]).optional(),
  page: zQueryInteger({ min: 1 }).default(1),
  limit: zQueryInteger({ min: 1, max: 100 }).default(10),
});

export const listMetricsQuery = z.object({
  page: zQueryInteger({ min: 1 }).default(1),
  limit: zQueryInteger({ min: 1, max: 100 }).default(20),
  sortBy: z.enum(["createdAt", "updatedAt", "logValue"]).default("createdAt"),
  sortOrder: z.enum(["ASC", "DESC"]).default("DESC"),
});

const listMetricCursorBase = z
  .object({
    limit: zQueryInteger({ min: 1, max: 100 }).default(20),
    sort: z.enum(METRIC_LOG_LIST_SORTS).default("-createdAt"),
    q: normalizedSearchParam,
    after: zListCursor(metricLogCursor),
    includeTotal: zStrictBooleanQuery.optional().default(false),
  })
  .strict();

export const listMetricQueryViaCursor = listMetricCursorBase
  .merge(FilterSchema)
  .transform((v) => {
    const logValue = v["filter[logValue]"] ?? v.filter?.logValue;
    const metricId = v["filter[metricId]"] ?? v.filter?.metricId;

    const filter: { logValue?: number; metricId?: string } = {};
    if (logValue !== undefined) filter.logValue = logValue;
    if (metricId) filter.metricId = metricId;

    return {
      limit: v.limit,
      sort: v.sort,
      q: v.q,
      after: v.after,
      includeTotal: v.includeTotal,
      filter: Object.keys(filter).length ? filter : undefined,
    };
  });

// Logs with `startDate <= loggedAt < endDate`, as the analytics range is bounded; either bound
// may be left open. An ISO datetime with an offset, so each names one instant (ADR-0079).
// An endDate at or before startDate is an empty range: it counts nothing and answers zeros,
// rather than a 400 the spec could not state (#315, ADR-0104).
export const aggregatedStatsQuery = z.object({
  metricId: zUUID.optional(),
  startDate: zISODateTime.optional(),
  endDate: zISODateTime.optional(),
});

export const createMetricLogSchema = z.object({ body: metricLogBody });
export const updateMetricLogSchema = z.object({
  params: z.object({ id: z.string().guid() }),
  body: metricLogUpdateBody,
});

export const getMetricLogByIdSchema = z.object({
  params: metricLogParams,
  query: z.object({
    metricId: zUUID,
  }),
});

export const getAllMetricLogsSchema = z.object({ query: listMetricLogsQuery });
export const listMetricLogsViaCursorSchema = z.object({
  query: listMetricQueryViaCursor,
});
export const deleteMetricLogSchema = z.object({ params: metricLogParams });
export const getAggregatedStatsSchema = z.object({
  query: aggregatedStatsQuery,
});

export const generateDummyMetricLogsBody = z.object({
  // A body field, so a JSON number, never a string or a boolean read as one (ADR-0138).
  count: z.number().int().min(1).max(MAX_DUMMY_METRIC_LOGS).default(50),
});

export const generateDummyMetricLogsSchema = z.object({
  params: z.object({ metricId: zUUID }),
  body: generateDummyMetricLogsBody,
});
