import { z } from "zod";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { ZodMessages } from "@/constants/zod/zod-messages.js"; // centralized error messages
// example-domain:start
import {
  METRIC_CATEGORY_COLOR_RULE,
  METRIC_CATEGORY_ICON_RULE,
  METRIC_CATEGORY_NAME_RULE,
  METRIC_DESCRIPTION_RULE,
  METRIC_LOG_VALUE_RULE,
  METRIC_DISPLAY_TEXT_RULE,
  METRIC_NAME_RULE,
  METRIC_UNIT_RULE,
} from "@/shared/constants/metric-constraints.js";
// example-domain:end
import { USERNAME_RULE } from "@/shared/constants/username-rule.js";
import { parseQueryNumber } from "@/shared/utils/query-number.js";
import { isStorableDate } from "@/shared/utils/storable-date.js";
import {
  EMAIL_RULE,
  NEW_PASSWORD_RULE,
  passwordBytes,
} from "@/shared/constants/credential-rules.js";
// example-domain:start
import {
  CONTROL_CHARS,
  getUnicodeLength,
  hasInvalidControlChars,
  hasNulByte,
  hasUnpairedSurrogates,
  TRIM_SPACES,
  TRIM_WHITESPACE,
} from "@/shared/utils/text-validation.js";
// example-domain:end

extendZodWithOpenApi(z);

/**
 * Reusable Zod Field Validations
 * - These base validators can be composed into full schemas
 */

// Reuse base rules
const UUID_PATTERN =
  "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$";
const UUID_REGEX = new RegExp(UUID_PATTERN);

/**
 * An id in a request, whatever its version, read in lower case. Postgres takes an id in capitals
 * and answers with it in lower case, while the code compares ids and names cache entries as
 * text, so one kept as typed was not found, or named an entry no write cleared (#509,
 * ADR-0146). Every id a request holds is checked through this.
 */
export const zGuid = (message?: string) =>
  z.string().guid({ message }).toLowerCase();

export const zUUID = zGuid(ZodMessages.common.invalidUUID)
  .regex(UUID_REGEX, { message: ZodMessages.common.invalidUUID })
  .openapi({ format: "uuid", pattern: UUID_PATTERN });

const ISO_DATE_TIME = z.regexes.datetime({ precision: null, offset: true });
export const REQUEST_DATE_RANGE = "Years 1 to 9999, in UTC.";

/**
 * The spec's pattern for a request date: one of zod's own forms, in the range. The contract run
 * sends what a pattern admits, whatever `format` says, so it states the whole form. No date the
 * API refuses fits it: year 0 does not, nor the first and last day with an offset that can move
 * them out of the range. Spelled with `[0-9]`, since that run reads it with Python's `re`,
 * whose `\d` takes any Unicode digit (#371).
 */
export const requestDatePattern = (...forms: RegExp[]): string => {
  const outOfRange = "0000|0001-01-01T.*[+]|9999-12-31T.*-";
  const either = forms.map(({ source }) => source.slice(1, -1)).join("|");
  return `^(?!${outOfRange})(?:${either})$`.replaceAll("\\d", "[0-9]");
};

const inStorableRange = (text: string) => isStorableDate(new Date(text));

/** `abort`, or the rules that compare two dates would run on a refused one. */
const OUT_OF_RANGE = {
  message: ZodMessages.common.dateOutOfRange,
  abort: true,
};

/**
 * An ISO 8601 date and time with an offset or `Z`, in years 1 to 9999 in UTC (ADR-0137).
 * `abort` keeps a value of another form to one message.
 */
export const zISODateTime = z
  .string()
  .datetime({ offset: true, abort: true })
  .refine(inStorableRange, OUT_OF_RANGE)
  .openapi({
    format: "date-time",
    pattern: requestDatePattern(ISO_DATE_TIME),
    description: REQUEST_DATE_RANGE,
  });

/** As `zISODateTime`, in UTC with a `Z` only: a bound of a range that is charted. */
export const zUTCDateTime = (invalid: string) =>
  z
    .string()
    .datetime({ message: invalid, abort: true })
    .refine(inStorableRange, OUT_OF_RANGE);

/**
 * A day (`2025-01-31`, midnight UTC) or a date and time with an offset, read as a `Date`; a
 * blank is none. Never `z.coerce.date()`, which is `new Date(value)`: it reads 5 as 1970,
 * 30 February as 2 March, and a text with no zone in the host's (ADR-0137).
 */
export const zDateOptional = z
  .preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z
      .union([z.iso.date(), z.iso.datetime({ offset: true })], {
        message: ZodMessages.common.invalidDate,
      })
      .refine(inStorableRange, OUT_OF_RANGE)
      .transform((text) => new Date(text))
      .optional(),
  )
  .openapi({
    type: "string",
    format: "date-time",
    pattern: requestDatePattern(z.regexes.date, ISO_DATE_TIME),
    example: "2023-01-01T00:00:00Z",
  });

/**
 * export const zMetricCategoryId = zUUID.optional().nullable();
 */
// A handle, not a sentence: it names the user's organization (#311, ADR-0101).
export const zUsername = z
  .string()
  .min(USERNAME_RULE.min, { message: ZodMessages.user.usernameMin })
  .max(USERNAME_RULE.max, { message: ZodMessages.user.usernameMax })
  .regex(new RegExp(USERNAME_RULE.pattern), {
    message: ZodMessages.user.usernameCharacters,
  })
  .openapi({ example: "jane.doe" });
export const zEmail = z
  .string()
  .email({
    message: ZodMessages.user.emailInvalid,
    pattern: new RegExp(EMAIL_RULE.pattern),
  })
  .max(EMAIL_RULE.max, { message: ZodMessages.user.emailMax });
// Login's password. Its minimum stays at 6, so a password set before a new one
// needed 8 still signs in (#467, ADR-0129).
export const zPassword = z
  .string()
  .min(6, { message: ZodMessages.user.passwordMin });
// A password being set: register, change and reset (#317 Y10, ADR-0111).
export const zNewPassword = z
  .string()
  .min(NEW_PASSWORD_RULE.min, { message: ZodMessages.user.newPasswordMin })
  .refine((value) => passwordBytes(value) <= NEW_PASSWORD_RULE.maxBytes, {
    message: ZodMessages.user.passwordMaxBytes,
  })
  .openapi({
    // JSON Schema counts characters; the rule counts bytes, so this is the
    // bound a client can check, and the description says the rest.
    maxLength: NEW_PASSWORD_RULE.maxBytes,
    description: `At least ${NEW_PASSWORD_RULE.min} characters and at most ${NEW_PASSWORD_RULE.maxBytes} bytes in UTF-8.`,
  });
export const zPasswordConfirmation = z
  .string()
  .min(NEW_PASSWORD_RULE.min, { message: ZodMessages.user.passwordConfirmMin });
export const zPublicProfile = z.boolean().optional();

// example-domain:start
/**
 * * Metric
 */
const CONTROL_CHARS_PATTERN_SOURCE = "^[^\\u0000-\\u001F\\u007F]*$";
const CONTROL_CHARS_WITH_NEWLINES_PATTERN_SOURCE =
  "^[^\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]*$";
// What a field admits that refuses control characters, is trimmed and then may not be empty
// (#544): spaces, one character `trim()` keeps, then anything. Every part repeats, and the `+`
// has to stay: without it Schemathesis no longer tries the longest text allowed.
const NOT_BLANK_PATTERN_SOURCE = `^[${TRIM_SPACES}]*[^${CONTROL_CHARS}${TRIM_WHITESPACE}]+[^${CONTROL_CHARS}]*$`;

const exceedsUnicodeLength = (value: string, max: number) =>
  getUnicodeLength(value) > max;
const fallsBelowUnicodeLength = (value: string, min: number) =>
  getUnicodeLength(value) < min;
export const zMetricName = z
  .string()
  .superRefine((value, ctx) => {
    if (hasInvalidControlChars(value) || hasUnpairedSurrogates(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metric.invalidCharacters,
      });
    }
  })
  .transform((value) => value.trim())
  .superRefine((value, ctx) => {
    if (fallsBelowUnicodeLength(value, METRIC_NAME_RULE.min)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metric.nameRequired,
      });
    }
    if (exceedsUnicodeLength(value, METRIC_NAME_RULE.max)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metric.nameTooLong,
      });
    }
  })
  .openapi({
    pattern: NOT_BLANK_PATTERN_SOURCE,
    minLength: METRIC_NAME_RULE.min,
    maxLength: METRIC_NAME_RULE.max,
  });
/**
 * * Metric Category
 */
// The domain's name rule, applied to the request (#388, ADR-0110): trimmed, 1 to
// 64 code points, as MetricCategoryName holds it. Before, only a non-empty
// string was asked for, so a name the column could not hold answered 500.
export const zMetricCategoryName = z
  .string()
  .superRefine((value, ctx) => {
    if (hasInvalidControlChars(value) || hasUnpairedSurrogates(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metricCategory.invalidCharacters,
      });
    }
  })
  .transform((value) => value.trim())
  .superRefine((value, ctx) => {
    if (fallsBelowUnicodeLength(value, METRIC_CATEGORY_NAME_RULE.min)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metricCategory.nameRequired,
      });
    }
    if (exceedsUnicodeLength(value, METRIC_CATEGORY_NAME_RULE.max)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metricCategory.nameTooLong,
      });
    }
  })
  .openapi({
    pattern: NOT_BLANK_PATTERN_SOURCE,
    minLength: METRIC_CATEGORY_NAME_RULE.min,
    maxLength: METRIC_CATEGORY_NAME_RULE.max,
  });
const hasNoNulByte = (value: string) => !hasNulByte(value);
// The spec says so too, so the contract run never sends one as valid
// (ADR-0104); the fuzzer found the gap on PUT /metric-categories/{id}.
const NO_NUL_BYTE_PATTERN = "^[^\\u0000]*$";
export const zMetricCategoryColor = z
  .string()
  .min(METRIC_CATEGORY_COLOR_RULE.min, {
    message: ZodMessages.metricCategory.colorRequired,
  })
  .max(METRIC_CATEGORY_COLOR_RULE.max, {
    message: ZodMessages.metricCategory.colorTooLong,
  })
  .refine(hasNoNulByte, {
    message: ZodMessages.metricCategory.invalidCharacters,
  })
  .openapi({ pattern: NO_NUL_BYTE_PATTERN });
export const zMetricCategoryIcon = z
  .string()
  .min(METRIC_CATEGORY_ICON_RULE.min, {
    message: ZodMessages.metricCategory.iconRequired,
  })
  .max(METRIC_CATEGORY_ICON_RULE.max, {
    message: ZodMessages.metricCategory.iconTooLong,
  })
  .refine(hasNoNulByte, {
    message: ZodMessages.metricCategory.invalidCharacters,
  })
  .openapi({ pattern: NO_NUL_BYTE_PATTERN });

export const zMetricCategoryId = zGuid(ZodMessages.metric.invalidCategoryId)
  .regex(UUID_REGEX, { message: ZodMessages.metric.invalidCategoryId })
  .openapi({ format: "uuid" })
  .nullable()
  .optional();
export const zMetricOriginalId = zGuid(
  ZodMessages.metric.invalidOriginalMetricId,
)
  .regex(UUID_REGEX, { message: ZodMessages.metric.invalidOriginalMetricId })
  .openapi({
    format: "uuid",
    description:
      "The metric this one was made from. It must be one of your own, in this organization: any other is answered 404. An update may send the stored one back unchanged.",
  })
  .nullable()
  .optional();
export const zMetricDescription = z
  .string()
  .refine(
    (value) => !exceedsUnicodeLength(value, METRIC_DESCRIPTION_RULE.max),
    { message: ZodMessages.metric.descriptionTooLong },
  )
  .refine(
    (value) =>
      !hasInvalidControlChars(value, true) && !hasUnpairedSurrogates(value),
    {
      message: ZodMessages.metric.invalidCharacters,
    },
  )
  .openapi({
    pattern: CONTROL_CHARS_WITH_NEWLINES_PATTERN_SOURCE,
    maxLength: METRIC_DESCRIPTION_RULE.max,
  });
export const zMetricDefaultUnit = z
  .string()
  .superRefine((value, ctx) => {
    if (hasInvalidControlChars(value) || hasUnpairedSurrogates(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metric.invalidCharacters,
      });
    }
  })
  .transform((value) => value.trim())
  .superRefine((value, ctx) => {
    if (fallsBelowUnicodeLength(value, METRIC_UNIT_RULE.min)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metric.unitRequired,
      });
    }
    if (exceedsUnicodeLength(value, METRIC_UNIT_RULE.max)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metric.unitTooLong,
      });
    }
  })
  .openapi({
    pattern: NOT_BLANK_PATTERN_SOURCE,
    minLength: METRIC_UNIT_RULE.min,
    maxLength: METRIC_UNIT_RULE.max,
  });
export const zMetricIsPublic = z.boolean().optional().default(false);

/**
 * * Metric Settings
 */
const goalTypeEnum = z.enum(["cumulative", "incremental"]);
const goalTypeNullable = z.union([goalTypeEnum, z.null()]);
export const zGoalTypeRequired = goalTypeEnum;
export const zGoalType = goalTypeNullable.optional();
const goalValueSchema = z
  .number()
  .positive(ZodMessages.metricSettings.goalValuePositive);
export const zGoalValueRequired = goalValueSchema;
export const zGoalValue = goalValueSchema.optional().nullable();
export const zAlertThresholds = z
  .number()
  .int({ message: ZodMessages.metricSettings.invalidAlertThreshold })
  .min(0, { message: ZodMessages.metricSettings.alertThresholdMin })
  .max(100, { message: ZodMessages.metricSettings.alertThresholdMax })
  .optional()
  .default(80);
export const zAlertThresholdsOptional = z
  .number()
  .int({ message: ZodMessages.metricSettings.invalidAlertThreshold })
  .min(0, { message: ZodMessages.metricSettings.alertThresholdMin })
  .max(100, { message: ZodMessages.metricSettings.alertThresholdMax })
  .optional();
/** At most 64 code points as sent, as the entity and the table hold it (ADR-0143). */
export const isDisplayTextWithinLimit = (value: string) =>
  !exceedsUnicodeLength(value, METRIC_DISPLAY_TEXT_RULE.max);
const zDisplayOptionText = z
  .string()
  .refine(isDisplayTextWithinLimit, {
    message: ZodMessages.metricSettings.displayOptionTooLong,
  })
  .superRefine((value, ctx) => {
    if (hasInvalidControlChars(value) || hasUnpairedSurrogates(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metricSettings.invalidDisplayOptions,
      });
    }
  })
  .openapi({
    pattern: CONTROL_CHARS_PATTERN_SOURCE,
    maxLength: METRIC_DISPLAY_TEXT_RULE.max,
  });
const displayOptionFields = {
  showOnDashboard: z.boolean(),
  priority: z.number().int().min(1).max(1000),
  chartType: zDisplayOptionText,
  color: zDisplayOptionText,
};
/** The display options a create sends: a field left out gets its default. */
export const zDisplayOptions = z
  .object({
    showOnDashboard: displayOptionFields.showOnDashboard.default(true),
    priority: displayOptionFields.priority.default(1),
    chartType: displayOptionFields.chartType.default("line"),
    color: displayOptionFields.color.default("#E897A3"),
  })
  .default({
    showOnDashboard: true,
    priority: 1,
    chartType: "line",
    color: "#E897A3",
  });
/**
 * The display options an update sends: a field left out stays out, so the stored value is
 * kept (ADR-0132). No default may be reachable from here: zod 4 applies one inside
 * `.optional()`, and the update would then reset what it was not sent.
 */
export const zDisplayOptionsUpdate = z
  .object(displayOptionFields)
  .partial()
  .openapi({
    description:
      "Only the fields sent change. A field left out keeps its stored value.",
  });

/**
 * * * Metric Log
 */
export const zPositiveFloat = z
  .number({
    error: (issue) =>
      issue.input === undefined
        ? ZodMessages.metricLog.logValueRequired
        : undefined,
  })
  .finite({ message: ZodMessages.metricLog.logValueFinite })
  .min(METRIC_LOG_VALUE_RULE.min, {
    message: ZodMessages.metricLog.logValueNonNegative,
  })
  .max(METRIC_LOG_VALUE_RULE.max, {
    message: ZodMessages.metricLog.logValueTooLarge,
  });

export const zLogType = z.enum(["manual", "automatic"], {
  error: (issue) =>
    issue.input === undefined
      ? ZodMessages.metricLog.logTypeInvalid
      : undefined,
});

// example-domain:end
/**
 * A query-string boolean: `true` or `false`, in any case, around any spaces. Anything else
 * is refused, never read as true. `z.coerce.boolean()` is `Boolean(value)`, so `"false"`
 * and `"0"` meant true on the metric-settings list (kit query-values-mean-what-they-say,
 * D-02). Every list's `includeTotal` uses this one.
 */
export const zStrictBooleanQuery = z
  .union([z.boolean(), z.string()])
  .transform((value) => {
    if (typeof value === "boolean") return value;
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
    return value;
  })
  .pipe(z.boolean());

const QUERY_DIGITS = /^[0-9]+$/;

/**
 * A query-string integer: digits only, then held to `min` and `max`. `z.coerce.number()` is
 * `Number(value)`, which reads `"0x10"` as 16, `"1e1"` as 10 and `" 5 "` as 5, none of them
 * an integer to the spec's `type: integer` (#374 Z23, ADR-0118). Anything but digits keeps
 * its type and is refused; the spec still reads `type: integer` with the bounds. Chain
 * `.default(n)` or `.optional()`: the default is the parsed number, so it needs no prefault.
 * Every integer query parameter uses this one. It is for the query string only: a JSON body
 * carries a number, and a non-integer one would be told about digits.
 */
export const zQueryInteger = ({ min, max }: { min: number; max?: number }) => {
  const integer = z
    .number({
      error: (issue) =>
        issue.code === "invalid_type"
          ? ZodMessages.common.queryInteger
          : undefined,
    })
    .int()
    .min(min);
  return z.preprocess(
    // A digit string past 2^53 stays a string, so it gets this message once
    // rather than two bounds messages for one field.
    (value) =>
      typeof value === "string" &&
      QUERY_DIGITS.test(value) &&
      Number.isSafeInteger(Number(value))
        ? Number(value)
        : value,
    max === undefined ? integer : integer.max(max),
  );
};

/**
 * A query-string number that need not be whole: read by `parseQueryNumber`, then held to
 * `min`. Anything it does not read, a blank or a repeated parameter included, keeps its type
 * and is refused with one message (#416, ADR-0136). For the query string only, as
 * `zQueryInteger` is, which stays the rule for a whole number.
 */
export const zQueryNumber = ({ min }: { min: number }) =>
  z.preprocess(
    (value) =>
      typeof value === "string" ? (parseQueryNumber(value) ?? value) : value,
    z
      .number({
        error: (issue) =>
          issue.code === "invalid_type"
            ? ZodMessages.common.queryNumber
            : undefined,
      })
      .min(min),
  );

/**
 * A list's `after`: blank, absent or null means the first page; anything else
 * must be a cursor the list's codec decodes, or the query answers 400 "Invalid
 * cursor" (ADR-0112). The string passes on unchanged, for the repository to
 * decode with the same codec. A cursor answered 500 once its id or date reached
 * the SQL unchecked (#317 Y12, Q20).
 */
export const zListCursor = (codec: { decode: (raw: string) => unknown }) =>
  z
    .union([z.string(), z.undefined(), z.null()])
    .optional()
    .transform((value, ctx) => {
      if (typeof value !== "string") return undefined;
      const trimmed = value.trim();
      if (!trimmed) return undefined;
      if (codec.decode(trimmed) === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: ZodMessages.common.invalidCursor,
        });
        return z.NEVER;
      }
      return trimmed;
    })
    .openapi({
      type: "string",
      description: "The `nextCursor` of the previous page.",
    });
