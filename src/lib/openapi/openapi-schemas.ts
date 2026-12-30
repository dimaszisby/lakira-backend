import { z } from "zod";
import type { ZodOpenAPIMetadata } from "@asteasolutions/zod-to-openapi";
import { registerSchema } from "./openapi-config.js";
// example-domain:start
import {
  metricBody,
  metricBodyPartial,
  metricDetailQuery,
  generateDummyMetricsBody,
} from "@/features/metric/infrastructure/http/schema.zod.js";
import {
  metricCategoryBody,
  createMetricCategoryDummyBody,
} from "@/features/metric-category/infrastructure/http/schema.zod.js";
import {
  settingsBody,
  settingsBodyPartial,
} from "@/features/metric-settings/infrastructure/http/schema.zod.js";
import {
  metricLogBody,
  metricLogUpdateBody,
  generateDummyMetricLogsBody,
} from "@/features/metric-log/infrastructure/http/schema.zod.js";
import { isIanaTimeZone, TZ_REGEX } from "@/utils/time-zone.js";
// example-domain:end
import {
  // example-domain:start
  REQUEST_DATE_RANGE,
  requestDatePattern,
  zISODateTime,
  // example-domain:end
  zNewPassword,
  zPassword,
  zPasswordConfirmation,
  zUsername,
} from "@/constants/zod/zod-rules.js";
import { ZodMessages } from "@/constants/zod/zod-messages.js";
import { EMAIL_RULE } from "@/shared/constants/credential-rules.js";
// example-domain:start
import {
  METRIC_DISPLAY_TEXT_RULE,
  METRIC_TREND_RULE,
} from "@/shared/constants/metric-constraints.js";
import {
  CONTROL_CHARS,
  TRIM_WHITESPACE,
} from "@/shared/utils/text-validation.js";
// example-domain:end

// openapi3-ts's `SchemaObject`, which the generator's metadata takes, has no `if`,
// `then`, `else` or `propertyNames`, though OpenAPI 3.1 allows them: such rules are cast
// once, here (#371).
type SchemaRule = Record<string, unknown>;
const schemaRules = (rules: SchemaRule) => rules as Partial<ZodOpenAPIMetadata>;

// Common Schemas
const UUID_PATTERN =
  "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$";
const UUID_REGEX = new RegExp(UUID_PATTERN);
// example-domain:start
// zod's own `datetime()` rule, the one the analytics routes run: UTC with a `Z`, an
// uppercase `T`, and no offset (#371), in the range every request date has (ADR-0137).
const UTC_DATETIME_PATTERN = requestDatePattern(
  z.regexes.datetime({ precision: null, offset: false, local: false }),
);
const CONTROL_CHARS_PATTERN = "^[^\\u0000-\\u001F\\u007F]*$";
const CONTROL_CHARS_REGEX = new RegExp(CONTROL_CHARS_PATTERN);
// What the display-option patch admits: the route trims the text, then refuses it empty or
// holding a control character (#371). So whitespace, control whitespace such as a tab
// included, may sit at either end; inside, no control character may.
const KEPT_CHAR = `[^${CONTROL_CHARS}${TRIM_WHITESPACE}]`;
const NOT_BLANK_TEXT_PATTERN = `^[${TRIM_WHITESPACE}]*${KEPT_CHAR}(?:[^${CONTROL_CHARS}]*${KEPT_CHAR})?[${TRIM_WHITESPACE}]*$`;
const NOT_BLANK_TEXT_REGEX = new RegExp(NOT_BLANK_TEXT_PATTERN);
// What a list's search admits: the route trims it and refuses it empty, so one character that
// trimming keeps is enough, wherever it sits. No `\S`, for the reason `CONTROL_CHARS` gives,
// and no `.`, which stops at a line break the route accepts (#390 Q21).
const SEARCH_PATTERN = `[^${TRIM_WHITESPACE}]`;
const SEARCH_REGEX = new RegExp(SEARCH_PATTERN);
// example-domain:end

// The pattern every request schema checks (`zEmail`). The spec's own copy once allowed `%`, so it
// admitted addresses the API answered 400 (#364).
const emailSchema = (example: string) =>
  z
    .string()
    .email()
    .max(EMAIL_RULE.max)
    .openapi({ example, format: "email", pattern: EMAIL_RULE.pattern });

export const UuidSchema = registerSchema(
  "Uuid",
  z.string().guid().regex(UUID_REGEX).openapi({
    format: "uuid",
    description: "A UUID identifier",
    example: "123e4567-e89b-42d3-a456-426614174000",
    pattern: UUID_PATTERN,
  }),
);

export const RateLimitErrorSchema = registerSchema(
  "RateLimitError",
  z.object({
    status: z.enum(["fail"]).openapi({ example: "fail" }),
    message: z
      .string()
      .openapi({ example: "Too many requests, please try again later." }),
  }),
);

export const SuccessResponseSchema = registerSchema(
  "SuccessResponse",
  z.object({
    status: z.string().openapi({ example: "success" }),
    message: z.string().optional().openapi({ example: "Operation successful" }),
    data: z.any().optional().openapi({ description: "Response data" }),
  }),
);

export const successEnvelope = <T extends z.ZodTypeAny>(schema: T) =>
  SuccessResponseSchema.extend({
    data: schema.optional(),
  });

const queryParamMetadata = (
  name: string,
  description: string,
  required = false,
) => ({
  param: {
    name,
    in: "query" as const,
    required,
    description,
  },
});

// example-domain:start
const deepObjectParamMetadata = (
  name: string,
  description: string,
  required = false,
) => ({
  param: {
    name,
    in: "query" as const,
    required,
    description,
    style: "deepObject" as const,
    explode: true,
  },
});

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
    const startValue = Date.parse(start);
    const endValue = Date.parse(end);
    if (Number.isNaN(startValue)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["start"],
        message: ZodMessages.analytics.invalidStartTimestamp,
      });
    }
    if (Number.isNaN(endValue)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["end"],
        message: ZodMessages.analytics.invalidEndTimestamp,
      });
    }
    if (
      !Number.isNaN(startValue) &&
      !Number.isNaN(endValue) &&
      endValue <= startValue
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["end"],
        message: ZodMessages.analytics.endAfterStart,
      });
    }
  }
};

export const MetricIdQuerySchema = z.object({
  metricId: UuidSchema.optional().openapi(
    queryParamMetadata(
      "metricId",
      "Optional metric identifier to scope the request",
    ),
  ),
});

// GET /metric-logs/stats (ADR-0079): the range is half-open, by when a value was logged.
const statsBoundSchema = (name: string, description: string) =>
  zISODateTime.optional().openapi({
    ...queryParamMetadata(name, `${description} ${REQUEST_DATE_RANGE}`),
    example:
      name === "startDate" ? "2025-01-01T00:00:00Z" : "2025-02-01T00:00:00Z",
  });

export const MetricLogStatsQuerySchema = MetricIdQuerySchema.extend({
  startDate: statsBoundSchema(
    "startDate",
    "Count logs whose loggedAt is at or after this instant. An ISO 8601 datetime with an offset.",
  ),
  endDate: statsBoundSchema(
    "endDate",
    "Count logs whose loggedAt is before this instant (exclusive). An ISO 8601 datetime with an offset. At or before startDate the range is empty and counts nothing.",
  ),
});

export const MetricIdRequiredQuerySchema = z.object({
  metricId: UuidSchema.openapi(
    queryParamMetadata(
      "metricId",
      "Metric identifier required for ownership validation",
      true,
    ),
  ),
});

const cursorLimitParam = queryParamMetadata(
  "limit",
  "Maximum number of records to return (1-100)",
);

const cursorSortParam = (
  name = "sort",
  description = "Sort field (prefix with - for DESC)",
) => queryParamMetadata(name, description);

// ADR-0112, decisions 3 and 4.
const cursorAfterParam = queryParamMetadata(
  "after",
  "The `nextCursor` of the previous page. Text that is no cursor answers 400. A cursor issued under another `sort` is ignored: the answer is the first page.",
);

const cursorIncludeTotalParam = queryParamMetadata(
  "includeTotal",
  "Set to true to include totalCount in the response",
);

const cursorSearchParam = queryParamMetadata(
  "q",
  "Optional free-text search term (trimmed; must be at least 1 character).",
);
const cursorSearchSchema = z
  .string()
  .min(1)
  .regex(SEARCH_REGEX)
  .openapi({
    ...cursorSearchParam,
    pattern: SEARCH_PATTERN,
  });
const nonWhitespaceSearchFieldSchema = z
  .string()
  .min(1)
  .regex(SEARCH_REGEX)
  .openapi({ pattern: SEARCH_PATTERN });

export const MetricCursorQueryParamsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional().openapi(cursorLimitParam),
  sort: z
    .enum([
      "createdAt",
      "-createdAt",
      "updatedAt",
      "-updatedAt",
      "name",
      "-name",
      "logCount",
      "-logCount",
    ] as const)
    .optional()
    .openapi(cursorSortParam()),
  q: cursorSearchSchema.optional(),
  after: z.string().optional().openapi(cursorAfterParam),
  includeTotal: z.boolean().optional().openapi(cursorIncludeTotalParam),
  filter: z
    .object({
      name: nonWhitespaceSearchFieldSchema.optional(),
      categoryId: UuidSchema.optional(),
    })
    .partial()
    .strict()
    .optional()
    .openapi(
      deepObjectParamMetadata(
        "filter",
        "Filter metrics by name and/or categoryId (deepObject).",
      ),
    ),
});

export const MetricCategoryCursorQueryParamsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional().openapi(cursorLimitParam),
  sort: z
    .enum([
      "createdAt",
      "-createdAt",
      "updatedAt",
      "-updatedAt",
      "name",
      "-name",
      "metricCount",
      "-metricCount",
    ] as const)
    .optional()
    .openapi(cursorSortParam()),
  q: cursorSearchSchema.optional(),
  after: z.string().optional().openapi(cursorAfterParam),
  includeTotal: z.boolean().optional().openapi(cursorIncludeTotalParam),
  filter: z
    .object({
      name: nonWhitespaceSearchFieldSchema.optional(),
    })
    .partial()
    .strict()
    .optional()
    .openapi(
      deepObjectParamMetadata(
        "filter",
        "Filter categories by name (deepObject).",
      ),
    ),
});

export const MetricLogCursorQueryParamsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional().openapi(cursorLimitParam),
  sort: z
    .enum([
      "createdAt",
      "-createdAt",
      "updatedAt",
      "-updatedAt",
      "logValue",
      "-logValue",
      "loggedAt",
      "-loggedAt",
    ] as const)
    .optional()
    .openapi(cursorSortParam()),
  q: z
    .string()
    .min(1)
    .regex(SEARCH_REGEX)
    .optional()
    .openapi({
      ...queryParamMetadata(
        "q",
        "Optional search by value: a number answers the logs with exactly that value, and any other text answers none",
      ),
      pattern: SEARCH_PATTERN,
    }),
  after: z.string().optional().openapi(cursorAfterParam),
  includeTotal: z.boolean().optional().openapi(cursorIncludeTotalParam),
  filter: z
    .object({
      metricId: UuidSchema.optional(),
      logValue: z.number().min(0).optional(),
    })
    .partial()
    .strict()
    .optional()
    .openapi(
      deepObjectParamMetadata(
        "filter",
        "Filter logs by metricId and/or logValue (deepObject).",
      ),
    ),
});

export const MetricSettingsCursorQueryParamsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional().openapi(cursorLimitParam),
  sort: z
    .enum([
      "createdAt",
      "-createdAt",
      "updatedAt",
      "-updatedAt",
      "isActive",
      "-isActive",
    ] as const)
    .optional()
    .openapi(cursorSortParam()),
  after: z.string().optional().openapi(cursorAfterParam),
  includeTotal: z.boolean().optional().openapi(cursorIncludeTotalParam),
  filter: z
    .object({
      metricId: UuidSchema.optional(),
      isActive: z.boolean().optional(),
    })
    .partial()
    .strict()
    .optional()
    .openapi(
      deepObjectParamMetadata(
        "filter",
        "Filter settings by metricId and/or isActive (deepObject).",
      ),
    ),
});
// example-domain:end

// Auth Schemas
export const UserSchema = registerSchema(
  "User",
  z.object({
    id: UuidSchema,
    username: z.string().openapi({ example: "testuser" }),
    email: z.string().email().openapi({ example: "test@example.com" }),
    isPublicProfile: z.boolean().openapi({ example: true }),
    emailVerifiedAt: z.string().datetime().nullable().openapi({
      example: null,
      description:
        "ISO 8601 timestamp when email was verified, or null if unverified",
    }),
    createdAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
    updatedAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
  }),
);

export const UserResponseSchema = registerSchema(
  "UserResponse",
  successEnvelope(UserSchema),
);

export const UpdateUserResponseSchema = registerSchema(
  "UpdateUserResponse",
  successEnvelope(
    z.object({
      user: UserSchema,
    }),
  ),
);

export const LoginRequestSchema = registerSchema(
  "LoginRequest",
  z.object({
    email: emailSchema("user@example.com"),
    // The route's own rule, lower than a new password's (#467).
    password: zPassword.openapi({ example: "password123" }),
  }),
);

const AuthTokenPayloadSchema = z.object({
  token: z.string().openapi({
    example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  }),
  user: UserSchema,
});

export const LoginResponseSchema = registerSchema(
  "LoginResponse",
  successEnvelope(AuthTokenPayloadSchema),
);

const RefreshTokenPayloadSchema = z.object({
  token: z.string().openapi({
    example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  }),
});

export const RefreshResponseSchema = registerSchema(
  "RefreshResponse",
  successEnvelope(RefreshTokenPayloadSchema),
);

export const SwitchOrgRequestSchema = registerSchema(
  "SwitchOrgRequest",
  z.object({
    organizationId: z.string().guid().regex(UUID_REGEX).openapi({
      format: "uuid",
      description: "Target organization ID to switch to",
      example: "123e4567-e89b-42d3-a456-426614174000",
      pattern: UUID_PATTERN,
    }),
  }),
);

export const LeaveOrgRequestSchema = registerSchema(
  "LeaveOrgRequest",
  z.object({
    organizationId: z.string().guid().regex(UUID_REGEX).openapi({
      format: "uuid",
      description:
        "The organization to leave: the one the access token is scoped to",
      example: "123e4567-e89b-42d3-a456-426614174000",
      pattern: UUID_PATTERN,
    }),
  }),
);

// `id` is the session's own through every refresh and organization switch: its token
// family's, never a token's.
export const SessionSchema = registerSchema(
  "Session",
  z.object({
    id: UuidSchema,
    startedAt: z.string().datetime().openapi({
      description:
        "When it was signed in to, or when the password was last changed from it",
      example: "2026-12-20T08:15:00.000Z",
    }),
    lastUsedAt: z
      .string()
      .datetime()
      .openapi({
        description:
          "Its last sign-in, refresh or organization switch. A call made with an access token does " +
          "not move it, so it can trail the last call by the access token's lifetime",
        example: "2026-12-24T09:30:00.000Z",
      }),
    userAgent: z
      .string()
      .nullable()
      .openapi({
        description:
          "The `User-Agent` sent with that last use, cut to 512 characters, or null. Text the " +
          "client chose: show it as text, never as markup",
        example: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)",
      }),
    isCurrent: z.boolean().openapi({
      description:
        "True for the session of the refresh cookie the request carried; false on every entry " +
        "without one",
      example: true,
    }),
  }),
);

export const SessionListResponseSchema = registerSchema(
  "SessionListResponse",
  successEnvelope(z.object({ sessions: z.array(SessionSchema).max(100) })),
);

export const EndSessionRequestSchema = registerSchema(
  "EndSessionRequest",
  z.object({
    currentPassword: z.string().min(1).openapi({ example: "OldPass123!" }),
  }),
);

export const CreateInviteRequestSchema = registerSchema(
  "CreateInviteRequest",
  z.object({
    email: emailSchema("invitee@example.com"),
    role: z.enum(["admin", "member"]).openapi({ example: "member" }),
  }),
);

export const AcceptInviteRequestSchema = registerSchema(
  "AcceptInviteRequest",
  z.object({
    token: z.string().min(1).openapi({
      example: "dGVzdC1pbnZpdGUtdG9rZW4",
    }),
  }),
);

export const ChangeMemberRoleRequestSchema = registerSchema(
  "ChangeMemberRoleRequest",
  z.object({
    role: z.enum(["admin", "member"]).openapi({ example: "admin" }),
  }),
);

export const MakeOwnerRequestSchema = registerSchema(
  "MakeOwnerRequest",
  z.object({
    currentPassword: z.string().min(1).openapi({ example: "OldPass123!" }),
  }),
);

export const MemberSchema = registerSchema(
  "Member",
  z.object({
    membershipId: UuidSchema,
    userId: UuidSchema,
    username: z.string().openapi({ example: "johndoe" }),
    email: z.string().email().openapi({ example: "john@example.com" }),
    role: z.enum(["owner", "admin", "member"]).openapi({ example: "member" }),
    status: z
      .enum(["active", "invited", "removed"])
      .openapi({ example: "active" }),
    joinedAt: z
      .string()
      .datetime()
      .openapi({ example: "2025-01-15T09:30:00Z" }),
  }),
);

// The organization lists page by cursor (api-tooling-residuals D-09, audit X27).
export const MembershipPageQuerySchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .openapi(
      queryParamMetadata("limit", "Rows per page, 1 to 100; 100 when omitted"),
    ),
  // An opaque cursor: the spec states its shape, and that one this API did not issue is
  // refused; no pattern can say which values it issued (#315, ADR-0104).
  after: z
    .string()
    .min(1)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional()
    .openapi(
      queryParamMetadata(
        "after",
        "The `nextCursor` of the previous page, base64url. A value this API did not issue is answered 400.",
      ),
    ),
});

const membershipNextCursor = z.string().nullable().openapi({
  description:
    "Pass as `after` for the next page; null on the last page. A page can hold fewer rows than `limit` and still be followed by another.",
  example: null,
});

export const MemberListResponseSchema = registerSchema(
  "MemberListResponse",
  successEnvelope(
    z.object({
      members: z.array(MemberSchema),
      nextCursor: membershipNextCursor,
    }),
  ),
);

export const WaitingInviteSchema = registerSchema(
  "WaitingInvite",
  z.object({
    inviteId: UuidSchema,
    email: z.string().email().openapi({ example: "new.member@example.com" }),
    role: z.enum(["admin", "member"]).openapi({
      description: "The role the invited person gets when they accept.",
      example: "member",
    }),
    invitedBy: z
      .object({
        userId: UuidSchema,
        username: z.string().openapi({ example: "johndoe" }),
      })
      .openapi({ description: "Who sent the invite." }),
    createdAt: z
      .string()
      .datetime()
      .openapi({ example: "2025-01-15T09:30:00Z" }),
    expiresAt: z
      .string()
      .datetime()
      .openapi({ example: "2025-01-22T09:30:00Z" }),
  }),
);

export const WaitingInviteListResponseSchema = registerSchema(
  "WaitingInviteListResponse",
  successEnvelope(
    z.object({
      invites: z.array(WaitingInviteSchema),
      nextCursor: membershipNextCursor,
    }),
  ),
);

export const UserOrganizationSchema = registerSchema(
  "UserOrganization",
  z.object({
    organizationId: UuidSchema,
    name: z.string().openapi({ example: "Acme" }),
    slug: z.string().openapi({ example: "acme" }),
    role: z.enum(["owner", "admin", "member"]).openapi({ example: "owner" }),
    joinedAt: z
      .string()
      .datetime()
      .openapi({ example: "2025-01-15T09:30:00Z" }),
    isCurrent: z.boolean().openapi({
      description:
        "True for the organization the presented access token is scoped to.",
      example: true,
    }),
  }),
);

export const UserOrganizationListResponseSchema = registerSchema(
  "UserOrganizationListResponse",
  successEnvelope(
    z.object({
      organizations: z.array(UserOrganizationSchema),
      nextCursor: membershipNextCursor,
    }),
  ),
);

export const RegisterRequestSchema = registerSchema(
  "RegisterRequest",
  z
    .object({
      // The request schema's own rule, so the spec cannot drift from it (#311).
      username: zUsername.openapi({ example: "newuser" }),
      email: emailSchema("newuser@example.com"),
      // The request schema's own rule (#317 Y10).
      password: zNewPassword.openapi({ example: "newpassword123" }),
      passwordConfirmation: zPasswordConfirmation.openapi({
        example: "newpassword123",
      }),
      isPublicProfile: z.boolean().optional().openapi({ example: true }),
    })
    .refine((data) => data.password === data.passwordConfirmation, {
      message: ZodMessages.user.passwordMismatch,
      path: ["passwordConfirmation"],
    }),
);

// The route's own rule: any key but two. `password` and `email` are refused with 400
// (ADR-0098); any other unknown key is dropped. The spec says exactly that, through
// `propertyNames`: a closed body would refuse what the API accepts, and forbidding the two
// keys as properties (`not: {}`) left Schemathesis's coverage phase unable to build a
// body (#371).
export const UpdateUserRequestSchema = registerSchema(
  "UpdateUserRequest",
  z
    .object({
      username: zUsername.optional().openapi({ example: "updateduser" }),
      isPublicProfile: z.boolean().optional().openapi({ example: false }),
    })
    .openapi({
      description:
        "The profile only. `password` and `email` are refused with 400: they change through `POST /auth/change-password` and `POST /auth/change-email`. Any other key is ignored.",
      ...schemaRules({
        propertyNames: { not: { enum: ["password", "email"] } },
      }),
    }),
);

export const ChangePasswordRequestSchema = registerSchema(
  "ChangePasswordRequest",
  z
    .object({
      currentPassword: z.string().min(1).openapi({ example: "OldPass123!" }),
      password: zNewPassword.openapi({ example: "BrandNewPass123!" }),
      passwordConfirmation: zPasswordConfirmation.openapi({
        example: "BrandNewPass123!",
      }),
    })
    .refine((data) => data.password === data.passwordConfirmation, {
      message: ZodMessages.user.passwordMismatch,
      path: ["passwordConfirmation"],
    }),
);

export const ChangeEmailRequestSchema = registerSchema(
  "ChangeEmailRequest",
  z.object({
    currentPassword: z.string().min(1).openapi({ example: "OldPass123!" }),
    email: emailSchema("new-address@example.com"),
  }),
);

export const ConfirmEmailChangeRequestSchema = registerSchema(
  "ConfirmEmailChangeRequest",
  z.object({
    token: z
      .string()
      .min(1)
      .openapi({ example: "AbCdEf0123456789AbCdEf0123456789AbCdEf01" }),
  }),
);

export const ForgotPasswordRequestSchema = registerSchema(
  "ForgotPasswordRequest",
  z.object({
    email: emailSchema("user@example.com"),
  }),
);

export const ResetPasswordRequestSchema = registerSchema(
  "ResetPasswordRequest",
  z
    .object({
      token: z.string().min(1).openapi({
        example: "AbCdEf0123456789AbCdEf0123456789AbCdEf01",
      }),
      password: zNewPassword.openapi({ example: "BrandNewPass123!" }),
      passwordConfirmation: zPasswordConfirmation.openapi({
        example: "BrandNewPass123!",
      }),
    })
    .refine((data) => data.password === data.passwordConfirmation, {
      message: ZodMessages.user.passwordMismatch,
      path: ["passwordConfirmation"],
    }),
);

export const VerifyEmailRequestSchema = registerSchema(
  "VerifyEmailRequest",
  z.object({
    token: z.string().min(1).openapi({
      example: "AbCdEf0123456789AbCdEf0123456789AbCdEf01",
    }),
  }),
);

// example-domain:start
// Metric Category Schemas
export const MetricCategorySchema = registerSchema(
  "MetricCategory",
  z.object({
    id: UuidSchema,
    name: z.string().openapi({ example: "Fitness" }),
    color: z.string().openapi({ example: "#FF5733" }),
    icon: z.string().openapi({ example: "🏃" }),
    userId: UuidSchema,
    metricCount: z.number().openapi({ example: 4 }),
    createdAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
    updatedAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
  }),
);

export const CreateMetricCategoryRequestSchema = registerSchema(
  "CreateMetricCategoryRequest",
  metricCategoryBody.openapi({
    example: { name: "New Category", color: "#123456", icon: "✨" },
  }),
);

export const UpdateMetricCategoryRequestSchema = registerSchema(
  "UpdateMetricCategoryRequest",
  metricCategoryBody.partial().openapi({
    example: { name: "Updated Category", color: "#654321" },
  }),
);

const CursorMetaSchema = {
  nextCursor: z.string().nullable().openapi({
    example: "eyJpZCI6IjEyMyJ9",
    description: "Opaque cursor for the next page",
  }),
  sort: z.string().openapi({
    example: "-createdAt",
    description: "Sort applied to the collection",
  }),
  limit: z
    .number()
    .int()
    .openapi({ example: 20, description: "Page size used in the request" }),
  q: z
    .string()
    .optional()
    .openapi({ example: "sleep", description: "Search term applied, if any" }),
  filter: z
    .record(z.string(), z.any())
    .optional()
    .openapi({ description: "Normalized filters applied to the query" }),
  totalCount: z.number().optional().openapi({
    example: 120,
    description:
      "Total number of records (present only when includeTotal=true)",
  }),
};

const MetricPreviewCategorySchema = z.object({
  id: UuidSchema,
  name: z.string().openapi({ example: "Health" }),
  icon: z.string().openapi({ example: "❤️" }),
  color: z.string().openapi({ example: "#FF0000" }),
});

export const MetricPreviewSchema = registerSchema(
  "MetricPreview",
  z.object({
    id: UuidSchema,
    name: z.string().openapi({ example: "Sleep Hours" }),
    description: z
      .string()
      .nullable()
      .openapi({ example: "Hours slept per day" }),
    defaultUnit: z.string().openapi({ example: "hours" }),
    isPublic: z.boolean().openapi({ example: false }),
    goalType: z.string().openapi({
      example: "cumulative",
      description:
        'The goal type the metric\'s settings hold, `cumulative` or `incremental`; "Not Set" when it has no settings or they hold none.',
    }),
    logCount: z.number().openapi({ example: 42 }),
    category: MetricPreviewCategorySchema.nullable(),
  }),
);

export const MetricCursorResponseSchema = registerSchema(
  "MetricCursorResponse",
  z.object({
    items: z.array(MetricPreviewSchema),
    ...CursorMetaSchema,
  }),
);

export const MetricDetailQueryParamsSchema = metricDetailQuery;

export const MetricCategoryCursorResponseSchema = registerSchema(
  "MetricCategoryCursorResponse",
  z.object({
    items: z.array(MetricCategorySchema),
    ...CursorMetaSchema,
  }),
);

// Metric Schemas
const NullableUuidField = z.string().uuid().nullable().openapi({
  description: "A UUID identifier or null when unset",
  example: null,
});

export const MetricSchema = registerSchema(
  "Metric",
  z.object({
    id: UuidSchema,
    userId: UuidSchema,
    originalMetricId: NullableUuidField.optional(),
    categoryId: NullableUuidField.optional(),
    name: z.string().openapi({ example: "Daily Steps" }),
    description: z
      .string()
      .optional()
      .nullable()
      .openapi({ example: "Number of steps walked per day" }),
    defaultUnit: z.string().openapi({ example: "steps" }),
    isPublic: z.boolean().openapi({ example: false }),
    createdAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
    updatedAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
  }),
);

export const CreateMetricRequestSchema = registerSchema(
  "CreateMetricRequest",
  metricBody,
);

export const UpdateMetricRequestSchema = registerSchema(
  "UpdateMetricRequest",
  metricBodyPartial,
);

// Metric Log Schemas
export const MetricLogSchema = registerSchema(
  "MetricLog",
  z.object({
    id: UuidSchema,
    metricId: UuidSchema,
    type: z.enum(["manual", "automatic"]).openapi({ example: "manual" }),
    logValue: z.number().min(0).openapi({ example: 10000 }),
    loggedAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
    createdAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
    updatedAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
  }),
);

export const CreateMetricLogRequestSchema = registerSchema(
  "CreateMetricLogRequest",
  metricLogBody.openapi({
    example: {
      metricId: "55555555-eeee-4eee-8eee-000000000005",
      logValue: 5000,
      type: "manual",
      loggedAt: "2023-01-01T10:00:00Z",
    },
  }),
);

export const UpdateMetricLogRequestSchema = registerSchema(
  "UpdateMetricLogRequest",
  metricLogUpdateBody.openapi({
    example: {
      logValue: 12000,
      type: "manual",
      loggedAt: "2023-01-01T13:00:00Z",
    },
  }),
);

export const MetricLogStatsResponseSchema = registerSchema(
  "MetricLogStatsResponse",
  z.object({
    average: z.number().openapi({ example: 80 }),
    min: z.number().openapi({ example: 10 }),
    max: z.number().openapi({ example: 150 }),
  }),
);

export const MetricLogCursorResponseSchema = registerSchema(
  "MetricLogCursorResponse",
  z.object({
    items: z.array(MetricLogSchema),
    ...CursorMetaSchema,
  }),
);

export const GenerateDummyMetricLogsRequestSchema = registerSchema(
  "GenerateDummyMetricLogsRequest",
  generateDummyMetricLogsBody.openapi({
    example: {
      count: 50,
    },
  }),
);

export const GenerateDummyMetricsRequestSchema = registerSchema(
  "GenerateDummyMetricsRequest",
  generateDummyMetricsBody.openapi({
    example: {
      count: 50,
    },
  }),
);

export const GenerateDummyMetricCategoriesRequestSchema = registerSchema(
  "GenerateDummyMetricCategoriesRequest",
  createMetricCategoryDummyBody.openapi({
    example: {
      count: 5,
    },
  }),
);

export const GenerateDummyMetricLogsResponseSchema = registerSchema(
  "GenerateDummyMetricLogsResponse",
  z.object({
    jobId: z.string().uuid().openapi({
      example: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      description:
        "UUID identifying the async job. Poll for completion or observe worker logs.",
    }),
  }),
);

// Metric Settings Schemas
export const MetricDisplayOptionsSchema = z.object({
  showOnDashboard: z.boolean().openapi({ example: true }),
  priority: z.number().int().min(1).max(1000).openapi({ example: 1 }),
  chartType: z
    .string()
    .max(METRIC_DISPLAY_TEXT_RULE.max)
    .regex(CONTROL_CHARS_REGEX)
    .openapi({ example: "line", pattern: CONTROL_CHARS_PATTERN }),
  color: z
    .string()
    .max(METRIC_DISPLAY_TEXT_RULE.max)
    .regex(CONTROL_CHARS_REGEX)
    .openapi({ example: "#E897A3", pattern: CONTROL_CHARS_PATTERN }),
});

const MetricSettingsGoalTypeSchema = z.union([
  z.enum(["cumulative", "incremental"]),
  z.null(),
]);

export const MetricSettingsSchema = registerSchema(
  "MetricSettings",
  z.object({
    id: UuidSchema,
    metricId: UuidSchema,
    isActive: z.boolean().openapi({ example: true }),
    goalEnabled: z.boolean().openapi({ example: true }),
    goalType: MetricSettingsGoalTypeSchema.openapi({ example: "cumulative" }),
    goalValue: z.number().nullable().openapi({ example: 10000 }),
    timeFrameEnabled: z.boolean().openapi({ example: false }),
    startDate: z
      .string()
      .datetime()
      .nullable()
      .openapi({ example: "2023-01-01T00:00:00Z" }),
    deadlineDate: z
      .string()
      .datetime()
      .nullable()
      .openapi({ example: "2023-02-01T00:00:00Z" }),
    alertEnabled: z.boolean().openapi({ example: false }),
    alertThresholds: z.number().nullable().openapi({ example: 80 }),
    isAchieved: z.boolean().openapi({ example: false }),
    displayOptions: MetricDisplayOptionsSchema,
    createdAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
    updatedAt: z
      .string()
      .datetime()
      .openapi({ example: "2023-01-01T12:00:00Z" }),
  }),
);

// The settings bodies' rules between fields, which the generator cannot read from a
// refine, stated as JSON Schema so a client and the contract run see them (ADR-0107,
// #371). That `deadlineDate` follows `startDate` compares two values, and a goal or alert
// value sent without its flag is judged by the stored one (ADR-0133). A schema can state
// neither, so the descriptions say them.
//
// No `allOf` here holds more than one schema. Schemathesis 4.4.4's coverage phase
// re-canonicalises such an `allOf` and, with an `if` in it, recurses until Hypothesis
// aborts the worker; the run still exits 0, having skipped the operation. So the two
// date rules chain through `else`, and the alert rule sits alone in `allOf`.
//
const BOTH_DATES_REQUIRED: SchemaRule = {
  required: ["startDate", "deadlineDate"],
  properties: {
    startDate: { type: "string", format: "date-time" },
    deadlineDate: { type: "string", format: "date-time" },
  },
};
const TIME_FRAME_ENABLED: SchemaRule = {
  properties: { timeFrameEnabled: { const: true } },
  required: ["timeFrameEnabled"],
};
const DEADLINE_AFTER_START =
  "Both dates are stored as their UTC calendar day, and `deadlineDate` must fall on a later day than `startDate` whenever both are sent; one on or before that day is refused with 400.";

const CREATE_SETTINGS_RULES = schemaRules({
  if: TIME_FRAME_ENABLED,
  then: BOTH_DATES_REQUIRED,
});

const UPDATE_SETTINGS_RULES = schemaRules({
  if: TIME_FRAME_ENABLED,
  then: BOTH_DATES_REQUIRED,
  else: {
    if: {
      not: { required: ["timeFrameEnabled"] },
      anyOf: [{ required: ["startDate"] }, { required: ["deadlineDate"] }],
    },
    then: BOTH_DATES_REQUIRED,
  },
  allOf: [
    {
      if: {
        properties: { alertEnabled: { const: true } },
        required: ["alertEnabled"],
      },
      then: {
        required: ["alertThresholds"],
        properties: { alertThresholds: { type: "integer" } },
      },
    },
  ],
});

export const CreateMetricSettingsRequestSchema = registerSchema(
  "CreateMetricSettingsRequest",
  settingsBody.openapi({
    description: `With \`timeFrameEnabled\` true, \`startDate\` and \`deadlineDate\` are required and not null. ${DEADLINE_AFTER_START} While \`goalEnabled\`, \`timeFrameEnabled\` or \`alertEnabled\` is false or not sent, the values it governs are stored as null, whatever is sent. With \`alertEnabled\` true, a null \`alertThresholds\` is stored as 80.`,
    ...CREATE_SETTINGS_RULES,
    example: {
      metricId: "55555555-eeee-4eee-8eee-000000000005",
      goalEnabled: true,
      goalType: "cumulative",
      goalValue: 100,
      timeFrameEnabled: false,
      displayOptions: {
        showOnDashboard: true,
        priority: 1,
        chartType: "line",
        color: "#E897A3",
      },
    },
  }),
);

export const UpdateMetricSettingsRequestSchema = registerSchema(
  "UpdateMetricSettingsRequest",
  settingsBodyPartial.openapi({
    description:
      "Send at least one field. With `timeFrameEnabled` true, or with either date and no `timeFrameEnabled`, `startDate` and `deadlineDate` are both required and not null, and `deadlineDate` must fall on a later UTC day than `startDate` (otherwise 400); each date is stored as its UTC day. With `timeFrameEnabled` false, both dates are cleared, whatever is sent. With `alertEnabled` true, `alertThresholds` is required and not null. With `goalEnabled` or `alertEnabled` false, the values it governs are cleared, whatever is sent. When that flag is not sent, the stored one decides: while it is false, a `goalType`, `goalValue` or `alertThresholds` that is not null is refused with 400, and while it is true, a null one is. A change of the goal's type, value or time frame sets `isAchieved` to false.",
    ...UPDATE_SETTINGS_RULES,
    example: {
      goalEnabled: true,
      goalType: "incremental",
      goalValue: 25,
      timeFrameEnabled: true,
      startDate: "2024-01-01T00:00:00Z",
      deadlineDate: "2024-02-01T00:00:00Z",
    },
  }),
);

const displayOptionPatchTextSchema = z
  .string()
  .min(1)
  .max(METRIC_DISPLAY_TEXT_RULE.max)
  .regex(NOT_BLANK_TEXT_REGEX)
  .openapi({
    pattern: NOT_BLANK_TEXT_PATTERN,
    description:
      "At most 64 characters as sent. Trimmed, then checked: whitespace alone, a control character inside the text, or an unpaired UTF-16 surrogate is refused with 400.",
  });

const MetricDisplayOptionsPatchSchema = z
  .object({
    showOnDashboard: z.boolean().optional(),
    priority: z.number().int().min(1).max(1000).optional(),
    chartType: displayOptionPatchTextSchema.optional(),
    color: displayOptionPatchTextSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!Object.keys(value).length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ZodMessages.metricSettings.displayOptionRequired,
        path: [],
      });
    }
  })
  .openapi({
    minProperties: 1,
    example: {
      showOnDashboard: true,
      priority: 2,
      chartType: "bar",
      color: "#00FFAA",
    },
  });

export const UpdateDisplayOptionsRequestSchema = registerSchema(
  "UpdateDisplayOptionsRequest",
  z.object({
    displayOptions: MetricDisplayOptionsPatchSchema,
  }),
);

export const MetricSettingsCursorResponseSchema = registerSchema(
  "MetricSettingsCursorResponse",
  // This list has no search (ADR-0143).
  z
    .object({
      items: z.array(MetricSettingsSchema),
      ...CursorMetaSchema,
    })
    .omit({ q: true }),
);

// A detail relation is null when `include` did not load it, as well as when the metric
// has none: `flat`, the default, loads none (#374 Z21).
const unloadedRelation = (missing: string) =>
  z.null().openapi({
    description: `Null when \`include\` does not name this relation (\`flat\`, the default, names none), or when ${missing}`,
    example: null,
  });

export const MetricDetailResponseSchema = registerSchema(
  "MetricDetailResponse",
  MetricSchema.extend({
    category: MetricCategorySchema.or(
      unloadedRelation("the metric belongs to no category"),
    ),
    settings: MetricSettingsSchema.or(
      unloadedRelation("the metric has no settings"),
    ),
    logs: z.array(MetricLogSchema).or(
      z.null().openapi({
        description:
          "Null when `include` does not name this relation (`flat`, the default, names none). Loaded, it is an array, empty when the metric has no recent logs",
        example: null,
      }),
    ),
  }),
);

// Trend Schemas
export const TrendDataPointSchema = registerSchema(
  "TrendDataPoint",
  z.object({
    date: z.string().openapi({
      example: "2023-01-01",
      description:
        "When the value was logged (the log's loggedAt), not when it was recorded. Points are in ascending date order.",
    }),
    value: z.number().openapi({ example: 7500 }),
  }),
);

export const TrendResponseSchema = registerSchema(
  "TrendResponse",
  z.array(TrendDataPointSchema).max(METRIC_TREND_RULE.maxPoints).openapi({
    description:
      "The logs of the last 30 days, oldest first. A metric with more than 1,000 of them gets the newest 1,000.",
  }),
);

// Analytics Schemas
const BUCKET_LABEL_DESCRIPTION =
  "The start of a bucket in the requested `tz`, written as if it were UTC: midnight of 2025-06-10 in Asia/Jakarta is `2025-06-10T00:00:00.000Z` (ADR-0062).";

const VisualizationSeriesSchema = z.object({
  bucketStartISO: z.string().datetime().openapi({
    example: "2023-01-01T00:00:00Z",
    description: BUCKET_LABEL_DESCRIPTION,
  }),
  value: z.number().nullable().openapi({ example: 42.5 }),
});

const BucketEnumSchema = z.enum(["1h", "1d", "1w", "1m", "1y"]);

const VisualizationRangeSchema = z.object({
  startISO: z.string().datetime(),
  endISO: z.string().datetime(),
  bucket: BucketEnumSchema,
});

const VisualizationStatsSchema = z.object({
  average: z.number().nullable().openapi({ example: 35.1 }),
  min: z.number().nullable().openapi({ example: 5 }),
  max: z.number().nullable().openapi({ example: 80 }),
  count: z.number().openapi({ example: 120 }),
});

const VisualizationMetaSchema = z.object({
  metricId: UuidSchema,
  unit: z.string().openapi({ example: "steps" }),
  bucket: z.string().openapi({ example: "1d" }),
  tz: z.string().openapi({ example: "Asia/Jakarta" }),
  range: z.object({
    startISO: z.string().datetime(),
    endISO: z.string().datetime(),
  }),
  fill: z.enum(["none", "zero", "nan"]).openapi({ example: "none" }),
});

export const VisualizationResponseSchema = registerSchema(
  "VisualizationResponse",
  z.object({
    metricId: UuidSchema,
    series: z.array(VisualizationSeriesSchema),
    stats: VisualizationStatsSchema,
    meta: VisualizationMetaSchema,
  }),
);

const DashboardVisualizationItemSchema = z.object({
  metricId: UuidSchema,
  name: z.string().openapi({ example: "Sleep" }),
  unit: z.string().openapi({ example: "hours" }),
  category_name: z.string().nullable().openapi({ example: "Wellness" }),
  category_icon: z.string().nullable().openapi({ example: "😴" }),
  category_color: z.string().nullable().openapi({ example: "#663399" }),
  priority: z.number().nullable().openapi({ example: 1 }),
  series: z.array(VisualizationSeriesSchema),
  stats: VisualizationStatsSchema,
  lastLogAt: z.string().datetime().nullable().openapi({
    example: "2025-06-10T12:00:00.000Z",
    description: "The newest log's stored instant (ADR-0062).",
  }),
  firstLogAt: z.string().datetime().nullable().openapi({
    example: "2025-01-02T08:30:00.000Z",
    description: "The oldest log's stored instant (ADR-0062).",
  }),
  totalLogs: z.number().int().openapi({ example: 42 }),
  latestValue: z.number().nullable().openapi({ example: 7.5 }),
  latestBucketStart: z
    .string()
    .datetime()
    .nullable()
    .openapi({
      example: "2025-06-10T00:00:00.000Z",
      description: `The bucket of the newest log. ${BUCKET_LABEL_DESCRIPTION}`,
    }),
  requestedRange: VisualizationRangeSchema,
  actualRange: VisualizationRangeSchema.openapi({
    description:
      "The range `series` covers: `requestedRange`, or the fallback range when the requested one holds no log.",
  }),
  fallbackRangeUsed: z.boolean(),
  fallbackStrategy: z
    .enum(["last_activity_window"])
    .nullable()
    .openapi({
      // The generator leaves null out of a nullable enum's values, and an OpenAPI 3.1
      // reader then refuses the null that every item without a fallback sends.
      enum: ["last_activity_window", null],
      description:
        "`last_activity_window` when `fallbackRangeUsed`: a window ending with the bucket of the newest log. Null otherwise.",
    }),
});

export const DashboardVisualizationResponseSchema = registerSchema(
  "DashboardVisualizationResponse",
  z.object({
    items: z.array(DashboardVisualizationItemSchema),
    meta: z.object({
      bucket: z.string().openapi({ example: "1d" }),
      tz: z.string().openapi({ example: "Asia/Jakarta" }),
      range: z.object({
        startISO: z.string().datetime(),
        endISO: z.string().datetime(),
      }),
      count: z.number().openapi({ example: 5 }),
      totalMetrics: z.number().int().openapi({
        example: 8,
        description: "Metrics shown on the dashboard, before `limit`.",
      }),
      fallbackMetrics: z.number().int().openapi({
        example: 1,
        description: "Items whose series uses the fallback range.",
      }),
    }),
    sync: z.object({
      etagSeed: z.string().openapi({
        description:
          "A hash of the request and the metrics' settings. Not the response's `ETag`, which is a digest of the body.",
      }),
    }),
  }),
);

const FillEnumSchema = z.enum(["none", "zero", "nan"]);
const RelativeLastWindowSchema = z
  .string()
  .regex(/^[1-9][0-9]*(h|d|w|m|y)$/, ZodMessages.analytics.invalidLast)
  .optional();

const VisualizationQueryRawSchema = z
  .object({
    bucket: BucketEnumSchema.default("1d").openapi({
      param: {
        name: "bucket",
        in: "query",
        required: false,
        description: "Aggregation bucket size (defaults to 1d when omitted).",
      },
    }),
    tz: z
      .string()
      .min(1)
      .regex(TZ_REGEX, { message: ZodMessages.analytics.invalidTimeZone })
      .optional()
      .refine((value) => value === undefined || isIanaTimeZone(value), {
        message: ZodMessages.analytics.invalidTimeZone,
      })
      .openapi({
        param: {
          name: "tz",
          in: "query",
          required: false,
          description:
            "An IANA time zone the server knows. When omitted, the server's `DEFAULT_TZ`: Asia/Jakarta unless the deployment sets another, so the spec names no fixed default. An older name, such as `Asia/Calcutta`, works as the zone's current one, and `meta.tz` returns the name as sent. A name that fits the pattern but is not a zone is refused with 400. Leave the parameter out rather than sending an empty string.",
        },
      }),
    fill: FillEnumSchema.default("none").openapi({
      param: {
        name: "fill",
        in: "query",
        required: false,
        description: "Missing bucket fill strategy",
      },
    }),
    start: z
      .string()
      .datetime()
      .optional()
      .openapi({
        pattern: UTC_DATETIME_PATTERN,
        param: {
          name: "start",
          in: "query",
          required: false,
          description:
            "Absolute start, a UTC date-time ending in `Z`, in years 1 to 9999: an offset such as `+07:00` is refused with 400. Send it with `end` and without `last`: a request with only one of `start` and `end` is refused with 400, and so is a range of more than `VIZ_MAX_BUCKETS` buckets of `bucket`.",
        },
      }),
    end: z
      .string()
      .datetime()
      .optional()
      .openapi({
        pattern: UTC_DATETIME_PATTERN,
        param: {
          name: "end",
          in: "query",
          required: false,
          description:
            "Absolute end, a UTC date-time ending in `Z`, in years 1 to 9999, strictly after `start`. An `end` at or before `start` is refused with 400, and so is one sent without `start`.",
        },
      }),
    last: RelativeLastWindowSchema.openapi({
      param: {
        name: "last",
        in: "query",
        required: false,
        description:
          "Relative range such as 7d or 12m (defaults to 30d; minimum is 1). The range runs through the end of the current bucket in the `tz` zone, so it includes values logged today, and it starts that many hours, days, weeks, months or years before that end; `meta.range.endISO` is therefore in the future. Send either this parameter or `start` and `end`: a request with both is refused with 400. A range of more than `VIZ_MAX_BUCKETS` buckets of `bucket` (400 by default), whether it comes from `last`, from `start` and `end`, or from the 30d default, is refused with 400: with `bucket=1h`, a request that sends no range is 722 buckets.",
      },
    }),
  })
  .strict();

const VisualizationBaseQuerySchema = VisualizationQueryRawSchema.superRefine(
  ({ start, end }, ctx) => {
    validateAbsoluteRange(start, end, ctx);
  },
);

export const VisualizationQueryParamsSchema = VisualizationBaseQuerySchema;

export const DashboardVisualizationQueryParamsSchema =
  VisualizationQueryRawSchema.extend({
    limit: z
      .number()
      .int()
      .min(1)
      .max(48)
      .optional()
      .openapi({
        param: {
          name: "limit",
          in: "query",
          required: false,
          description: "Maximum number of metrics to include",
        },
      }),
  })
    .strict()
    .superRefine(({ start, end }, ctx) => {
      validateAbsoluteRange(start, end, ctx);
    });
// example-domain:end
