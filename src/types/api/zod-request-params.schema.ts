import { z } from "zod";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { UuidSchema } from "@/lib/openapi/openapi-schemas.js";

extendZodWithOpenApi(z);

/**
 * * Zod Schemas for Request Parameters
 */

export const GetByIdParamSchema = z.object({
  id: UuidSchema.openapi({
    param: {
      name: "id",
      in: "path",
      required: true,
      description: "A UUID identifier for the resource",
    },
  }),
});
// example-domain:start

export const GetTrendParamsSchema = z.object({
  metricId: UuidSchema.openapi({
    param: {
      name: "metricId",
      in: "path",
      required: true,
      description: "UUID identifier of the metric",
    },
  }),
});
// example-domain:end
