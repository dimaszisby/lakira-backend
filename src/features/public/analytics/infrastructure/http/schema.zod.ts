import { z } from "zod";
import { ZodMessages } from "@/constants/zod/zod-messages.js";
import {
  zGuid,
  zQueryInteger,
  zUTCDateTime,
} from "@/constants/zod/zod-rules.js";
import { env } from "@/config/envManager.js";
import { resolveBucket } from "../../domain/buckets.js";
import {
  LAST_WINDOW_REGEX,
  parseRelativeWindow,
  resolveRelativeRange,
  type RelativeUnit,
} from "../../domain/relative-range.js";
import { isIanaTimeZone } from "@/utils/time-zone.js";

const DEFAULT_TZ = env.DEFAULT_TZ;
const BucketEnum = z.enum(["1h", "1d", "1w", "1m", "1y"]);
const FillEnum = z.enum(["none", "zero", "nan"]);
const MAX_BUCKETS = env.VIZ_MAX_BUCKETS;
const MAX_DATE_RANGE_MS = 8_640_000_000_000_000; // JS Date min/max span (~275k years)
const LAST_UNIT_MS: Record<RelativeUnit, number> = {
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  m: 30 * 24 * 60 * 60 * 1000,
  y: 365 * 24 * 60 * 60 * 1000,
};
const RelativeWindow = z
  .string()
  .regex(LAST_WINDOW_REGEX, ZodMessages.analytics.invalidLast)
  .optional();

const tzSchema = z
  .string()
  .default(DEFAULT_TZ)
  .refine(isIanaTimeZone, ZodMessages.analytics.invalidTimeZone);

const validateAbsoluteRange = (
  start: string | undefined,
  end: string | undefined,
  ctx: z.RefinementCtx,
) => {
  if (start && !end) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["end"],
      message: ZodMessages.analytics.endRequired,
    });
  }
  if (!start && end) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["start"],
      message: ZodMessages.analytics.startRequired,
    });
  }
  if (start && end) {
    const s = Date.parse(start);
    const e = Date.parse(end);
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["end"],
        message: ZodMessages.analytics.endAfterStart,
      });
    }
  }
};

const resolveRange = (
  bucket: z.infer<typeof BucketEnum>,
  start: string | undefined,
  end: string | undefined,
  last: string | undefined,
  tz: string,
) => {
  if (start && end) {
    return { startISO: start, endISO: end };
  }
  // A relative range runs through the end of the current bucket in the requested
  // zone, so a value logged today is in it (ADR-0062).
  return resolveRelativeRange({
    last: last ?? "30d",
    bucket,
    tz,
    now: new Date(),
  });
};

const validateRelativeWindow = (
  bucket: z.infer<typeof BucketEnum>,
  start: string | undefined,
  end: string | undefined,
  last: string | undefined,
  ctx: z.RefinementCtx,
) => {
  if (start && end) return;
  if (!last) return;
  const parsed = parseRelativeWindow(last);
  if (!parsed) return;
  const unitMs = LAST_UNIT_MS[parsed.unit];
  const maxUnits = Math.floor(MAX_DATE_RANGE_MS / unitMs);
  if (parsed.amount > maxUnits) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["last"],
      message: ZodMessages.analytics.lastTooLarge,
    });
    return;
  }
  const windowMs = parsed.amount * unitMs;
  const spec = resolveBucket(bucket);
  const est = Math.ceil(windowMs / spec.approxMs) + 2;
  if (est > MAX_BUCKETS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["last"],
      message: ZodMessages.analytics.tooManyBuckets(spec.iso, est, MAX_BUCKETS),
    });
  }
};

const VisualizationQueryBase = z
  .object({
    bucket: BucketEnum.default("1d"),
    tz: tzSchema,
    fill: FillEnum.default("none"),
    start: zUTCDateTime(ZodMessages.analytics.invalidStartDate).optional(),
    end: zUTCDateTime(ZodMessages.analytics.invalidEndDate).optional(),
    last: RelativeWindow,
  })
  .strict()
  .superRefine((input, ctx) => {
    validateAbsoluteRange(input.start, input.end, ctx);
    if ((input.start || input.end) && input.last) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["last"],
        message: ZodMessages.analytics.lastOrRange,
      });
    }
    validateRelativeWindow(
      input.bucket,
      input.start,
      input.end,
      input.last,
      ctx,
    );
  });

const DashboardVisualizationQueryBase = z
  .object({
    bucket: BucketEnum.default("1d"),
    tz: tzSchema,
    fill: FillEnum.default("none"),
    limit: zQueryInteger({ min: 1, max: 48 }).default(12),
    start: zUTCDateTime(ZodMessages.analytics.invalidStartDate).optional(),
    end: zUTCDateTime(ZodMessages.analytics.invalidEndDate).optional(),
    last: RelativeWindow,
  })
  .strict()
  .superRefine((input, ctx) => {
    validateAbsoluteRange(input.start, input.end, ctx);
    if ((input.start || input.end) && input.last) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["last"],
        message: ZodMessages.analytics.lastOrRange,
      });
    }
    validateRelativeWindow(
      input.bucket,
      input.start,
      input.end,
      input.last,
      ctx,
    );
  });

const VisualizationQuery = VisualizationQueryBase.transform((input) => {
  const { startISO, endISO } = resolveRange(
    input.bucket,
    input.start,
    input.end,
    input.last,
    input.tz,
  );
  return {
    bucket: input.bucket,
    tz: input.tz,
    fill: input.fill,
    start: startISO,
    end: endISO,
  };
});

const DashboardVisualizationQuery = DashboardVisualizationQueryBase.transform(
  (input) => {
    const { startISO, endISO } = resolveRange(
      input.bucket,
      input.start,
      input.end,
      input.last,
      input.tz,
    );
    return {
      bucket: input.bucket,
      tz: input.tz,
      fill: input.fill,
      limit: input.limit,
      start: startISO,
      end: endISO,
    };
  },
);

export const getVisualizationSchema = z.object({
  params: z.object({ metricId: zGuid(ZodMessages.analytics.invalidMetricId) }),
  query: VisualizationQuery,
});

export const getDashboardVizSchema = z.object({
  query: DashboardVisualizationQuery,
});
