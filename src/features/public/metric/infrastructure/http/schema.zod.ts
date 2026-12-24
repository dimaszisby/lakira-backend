import { z } from "zod";
import { metricCursor, METRIC_LIST_SORTS } from "../metric-cursor.js";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import {
  zUUID,
  zMetricName,
  zMetricCategoryId,
  zMetricDescription,
  zMetricDefaultUnit,
  zMetricIsPublic,
  zMetricOriginalId,
  zStrictBooleanQuery,
  zListCursor,
  zQueryInteger,
} from "@/constants/zod/zod-rules.js";
import { ZodMessages } from "@/constants/zod/zod-messages.js";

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

const filterObject = z
  .object({
    name: normalizedSearchParam,
    categoryId: zUUID.optional(),
  })
  .partial()
  .strict();

const FilterSchema = z
  .object({
    ["filter[name]"]: normalizedSearchParam.optional(),
    ["filter[categoryId]"]: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      zUUID.optional(),
    ),
    filter: filterObject.optional(),
  })
  .strict();

/** ===== Base pieces ===== */
export const metricParams = z.object({ id: zUUID });
export const metricTrendParams = z.object({ metricId: z.string().guid() });

export const metricBody = z.object({
  categoryId: zMetricCategoryId.optional(),
  originalMetricId: zMetricOriginalId.optional(),
  name: zMetricName,
  description: zMetricDescription.optional(),
  defaultUnit: zMetricDefaultUnit,
  isPublic: zMetricIsPublic,
});

const metricBodyUpdate = metricBody.extend({
  isPublic: z.boolean().optional(),
});

export const metricBodyPartial = metricBodyUpdate
  .partial()
  .strict()
  .superRefine((data, ctx) => {
    if (Object.keys(data).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide at least one field to update.",
        path: [],
      });
    }
  })
  .openapi({ minProperties: 1, additionalProperties: false });

export const listMetricsQuery = z.object({
  page: zQueryInteger({ min: 1 }).default(1),
  limit: zQueryInteger({ min: 1, max: 100 }).default(20),
  sortBy: z
    .enum([
      "createdAt",
      "updatedAt",
      "name",
      "logCount",
      "defaultUnit",
      "isPublic",
    ])
    .default("createdAt"),
  sortOrder: z.enum(["ASC", "DESC"]).default("DESC"),
});

const listMetricQueryRaw = z
  .object({
    limit: zQueryInteger({ min: 1, max: 100 }).default(20),
    sort: z.enum(METRIC_LIST_SORTS).default("-createdAt"),
    q: normalizedSearchParam,
    after: zListCursor(metricCursor),
    includeTotal: zStrictBooleanQuery.optional().default(false),
  })
  .merge(FilterSchema)
  .strict();

export const listMetricQueryViaCursor = listMetricQueryRaw.transform((v) => {
  const name = v["filter[name]"] ?? v.filter?.name;
  const categoryId = v["filter[categoryId]"] ?? v.filter?.categoryId;

  const filter: { name?: string; categoryId?: string } = {};
  if (name) filter.name = name;
  if (categoryId) filter.categoryId = categoryId;

  return {
    limit: v.limit,
    sort: v.sort,
    q: v.q,
    after: v.after,
    includeTotal: v.includeTotal,
    filter: Object.keys(filter).length ? filter : undefined,
  };
});

export const listMetricQueryDocSchema = listMetricQueryRaw;

const includeCsvPattern =
  "^(settings|category|logs)(,(settings|category|logs))*$";
// The spec's own pattern, so the route takes what the spec does and nothing else (ADR-0138).
const csvIncludes = z
  .string()
  .regex(
    new RegExp(includeCsvPattern),
    "include must be 'flat' | 'full' or a CSV of: settings,category,logs",
  )
  .openapi({
    example: "settings,category",
    pattern: includeCsvPattern,
  });

export const metricDetailQuery = z.object({
  include: z
    .union([z.enum(["flat", "full"]), csvIncludes])
    .optional()
    .default("flat"),
  logsLimit: zQueryInteger({ min: 1, max: 200 }).default(20),
});

/** ===== Schema Bags ===== */
export const createMetricSchema = z.object({ body: metricBody });
export const updateMetricSchema = z.object({
  params: metricParams,
  body: metricBodyPartial,
});
export const getMetricSchema = z.object({
  params: metricParams,
  query: metricDetailQuery,
});
export const deleteMetricSchema = z.object({ params: metricParams });
export const getMetricTrendSchema = { params: metricTrendParams };
export const getAllMetricsSchema = z.object({ query: listMetricsQuery });
export const getAllMetricsViaCursorSchema = z.object({
  query: listMetricQueryViaCursor,
});

export const generateDummyMetricsBody = z.object({
  // A body field, so a JSON number, never a string or a boolean read as one (ADR-0138).
  count: z.number().int().min(1).max(1000).default(50),
});
export const generateDummyMetricsSchema = z.object({
  body: generateDummyMetricsBody,
});

/** ===== Types ===== */
export type CreateMetricInput = z.infer<typeof metricBody>;
export type UpdateMetricInput = z.infer<typeof metricBodyPartial>;
export type GetMetricParams = z.infer<typeof metricParams>;
export type GetMetricDetailQuery = z.infer<typeof metricDetailQuery>;
export type ListMetricsQuery = z.infer<typeof listMetricsQuery>;
