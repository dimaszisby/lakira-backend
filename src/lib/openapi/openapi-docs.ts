import { OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import type { ComponentsObject } from "openapi3-ts/oas31";
import { z } from "zod";
import {
  REFRESH_TOKEN_EXAMPLE,
  REFRESH_TOKEN_PATTERN,
  openApiDocument,
  registry,
} from "./openapi-config.js";
import { APP_SHORT_NAME } from "@/config/app-name.js";
import {
  LoginRequestSchema,
  LoginResponseSchema,
  RegisterRequestSchema,
  UserResponseSchema,
  UpdateUserResponseSchema,
  UpdateUserRequestSchema,
  ChangePasswordRequestSchema,
  ChangeEmailRequestSchema,
  ConfirmEmailChangeRequestSchema,
  ForgotPasswordRequestSchema,
  ResetPasswordRequestSchema,
  RateLimitErrorSchema,
  VerifyEmailRequestSchema,
  // example-domain:start
  MetricCategorySchema,
  CreateMetricCategoryRequestSchema,
  UpdateMetricCategoryRequestSchema,
  MetricCategoryCursorResponseSchema,
  MetricCategoryCursorQueryParamsSchema,
  MetricSchema,
  CreateMetricRequestSchema,
  UpdateMetricRequestSchema,
  MetricCursorResponseSchema,
  MetricCursorQueryParamsSchema,
  MetricDetailResponseSchema,
  MetricDetailQueryParamsSchema,
  MetricLogSchema,
  CreateMetricLogRequestSchema,
  UpdateMetricLogRequestSchema,
  MetricLogStatsResponseSchema,
  MetricLogStatsQuerySchema,
  MetricLogCursorResponseSchema,
  MetricLogCursorQueryParamsSchema,
  GenerateDummyMetricLogsRequestSchema,
  GenerateDummyMetricLogsResponseSchema,
  GenerateDummyMetricsRequestSchema,
  GenerateDummyMetricCategoriesRequestSchema,
  MetricDisplayOptionsSchema,
  MetricSettingsSchema,
  CreateMetricSettingsRequestSchema,
  UpdateMetricSettingsRequestSchema,
  UpdateDisplayOptionsRequestSchema,
  MetricSettingsCursorResponseSchema,
  MetricSettingsCursorQueryParamsSchema,
  TrendResponseSchema,
  MetricIdRequiredQuerySchema,
  VisualizationResponseSchema,
  DashboardVisualizationResponseSchema,
  VisualizationQueryParamsSchema,
  DashboardVisualizationQueryParamsSchema,
  // example-domain:end
  SuccessResponseSchema,
  RefreshResponseSchema,
  SwitchOrgRequestSchema,
  LeaveOrgRequestSchema,
  SessionListResponseSchema,
  EndSessionRequestSchema,
  CreateInviteRequestSchema,
  AcceptInviteRequestSchema,
  ChangeMemberRoleRequestSchema,
  MakeOwnerRequestSchema,
  MemberListResponseSchema,
  MembershipPageQuerySchema,
  UserOrganizationListResponseSchema,
  WaitingInviteListResponseSchema,
  // example-domain:start
  successEnvelope,
  // example-domain:end
} from "./openapi-schemas.js";
import {
  GetByIdParamSchema,
  // example-domain:start
  GetTrendParamsSchema,
  // example-domain:end
} from "@/types/api/zod-request-params.schema.js";

// The refresh cookie as login sets it: 64 random bytes in base64url, 86 characters
// (`RefreshTokenCrypto`). As any string, the generator sent a Cookie header Node's parser
// refused, answered 400 "Malformed HTTP request" (#364).
const refreshCookie = (description: string) =>
  z
    .string()
    .regex(new RegExp(REFRESH_TOKEN_PATTERN))
    .openapi({
      description: `${description}; 86 base64url characters`,
      example: REFRESH_TOKEN_EXAMPLE,
    });

// Response headers, declared once in openapi-config.ts (kit
// error-envelope-residuals, D-09). A route that sends one of them points at it here;
// it does not describe the header again.
const REFRESH_COOKIE_HEADERS = {
  "Set-Cookie": { $ref: "#/components/headers/RefreshCookie" },
};
const CLEARED_REFRESH_COOKIE_HEADERS = {
  "Set-Cookie": { $ref: "#/components/headers/ClearedRefreshCookie" },
};
// Every limiter, and the login lockout, sends Retry-After with its 429
// (kit release-and-retry-after, D-02).
const RETRY_AFTER_HEADER = {
  "Retry-After": { $ref: "#/components/headers/RetryAfter" },
};
// example-domain:start
const VALIDATOR_HEADERS = {
  ETag: { $ref: "#/components/headers/ETag" },
  "Cache-Control": { $ref: "#/components/headers/VisualizationCacheControl" },
};
// Both analytics routes answer a matching If-None-Match with this.
const NOT_MODIFIED_RESPONSE = {
  description:
    "Not modified: `If-None-Match` matched the current `ETag`. No body; reuse the stored response.",
  headers: VALIDATOR_HEADERS,
};
const conditionalRequestHeaders = z.object({
  "If-None-Match": z.string().optional().openapi({
    description:
      "The `ETag` of a response stored earlier. When it still matches, the answer is a 304 with no body.",
    example: '"mJ3k0sVw2xQ9uYtR1aBcDeFgHiJ"',
  }),
});
// example-domain:end

// Register all schemas with the OpenAPIRegistry
// This is done in openapi-schemas.ts directly using registry.register

// Define paths for Auth
registry.registerPath({
  method: "post",
  path: "/auth/register",
  tags: ["Auth"],
  summary: "Register a new user",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: RegisterRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "User registered successfully",
      headers: REFRESH_COOKIE_HEADERS,
      content: {
        "application/json": {
          schema: LoginResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    429: {
      description:
        "Too many registration attempts from this IP (RATE_LIMIT_REGISTER_IP_MAX per hour)",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/login",
  tags: ["Auth"],
  summary: "Log in a user",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: LoginRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "User logged in successfully",
      headers: REFRESH_COOKIE_HEADERS,
      content: {
        "application/json": {
          schema: LoginResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/auth/profile",
  tags: ["Auth"],
  summary: "Get current user's profile",
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: "Current user profile",
      content: {
        "application/json": {
          schema: UserResponseSchema,
        },
      },
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "put",
  path: "/auth/profile",
  tags: ["Auth"],
  summary: "Update current user's profile",
  description:
    "Changes the username and whether the profile is public. A body carrying `password` or `email` " +
    "is refused with 400: the password is changed with `POST /auth/change-password` and the email " +
    "with `POST /auth/change-email`, each of which asks for the current password. A new username " +
    "follows the registration rule; the current one, sent back unchanged, is accepted as it is, " +
    "even one registered before the rule.",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: UpdateUserRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "User profile updated successfully",
      content: {
        "application/json": {
          schema: UpdateUserResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/change-password",
  tags: ["Auth"],
  summary: "Change the password",
  description:
    "Asks for the current password. A wrong one answers 400 with an error on `currentPassword`, " +
    "never 401, and counts toward a per-session limit: after 5 wrong ones within 15 minutes the route " +
    "answers 429 until the window passes. A new password equal to the current one answers 400 on " +
    "`password`. On success every session the user has ends: each refresh token issued before " +
    "the change answers 401 at `POST /auth/refresh`, and the session making the change continues on " +
    "the new refresh cookie sent with the 200. An access token already issued stays valid until it " +
    "expires. Reset links sent before the change stop working.",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: ChangePasswordRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Password changed; other devices signed out",
      headers: REFRESH_COOKIE_HEADERS,
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    429: {
      description:
        "Too many wrong current passwords in this session (5 within 15 minutes), or too many requests " +
        "(RATE_LIMIT_USER_MAX per 15 minutes)",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/change-email",
  tags: ["Auth"],
  summary: "Ask to change the email",
  description:
    "Asks for the current password, as `POST /auth/change-password` does, and shares its per-session " +
    "count of wrong ones: after 5 within 15 minutes either route answers 429. The new address must " +
    "differ from the current one (400 on `email`) and not belong to another account (409). " +
    "The account's email does not change here: a 202 stores a pending change, sends a confirmation " +
    "link to the new address, valid for 24 hours, and tells the old address, naming the new one " +
    "masked. A new request replaces a pending one, and a password change or reset cancels it.",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: ChangeEmailRequestSchema,
        },
      },
    },
  },
  responses: {
    202: {
      description: "Pending; the new address must confirm the change",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    429: {
      description:
        "Too many wrong current passwords in this session (5 within 15 minutes, shared with " +
        "`POST /auth/change-password`), or too many requests (RATE_LIMIT_EMAIL_CHANGE_USER_MAX per hour)",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/confirm-email-change",
  tags: ["Auth"],
  summary: "Confirm an email change",
  description:
    "Takes the single-use token from the link sent to the new address. The account's email " +
    "becomes that address, marked verified, and verification and reset links sent before it stop " +
    "working. Returns a generic 400 for an unknown, used, replaced or expired token, and 409 when " +
    "the address has been taken since the request. No JWT required: the link may be opened on " +
    "another device.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: ConfirmEmailChangeRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Email changed and verified",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    429: {
      description:
        "Too many token submissions from this address (RATE_LIMIT_EMAIL_VERIFICATION_IP_MAX per hour, " +
        "shared with `POST /auth/verify-email`)",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/logout",
  tags: ["Auth"],
  summary: "Log out the current user",
  description:
    `Revokes the refresh-token family of the \`${APP_SHORT_NAME}_refresh\` cookie, when the ` +
    "request carries it, and clears the cookie. The cookie is the only thing it " +
    "revokes by: its path covers `/auth/logout`, so a browser sends it here, and a server-side " +
    "client sends it itself. A `500` means the session may not have ended: the cookie is kept, " +
    "so the request can be sent again.",
  request: {
    cookies: z.object({
      [`${APP_SHORT_NAME}_refresh`]: refreshCookie(
        "Opaque refresh token; without it, logout revokes nothing",
      ).optional(),
    }),
  },
  responses: {
    200: {
      description: "User logged out successfully",
      headers: CLEARED_REFRESH_COOKIE_HEADERS,
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/refresh",
  tags: ["Auth"],
  summary: "Rotate refresh token and get a new access token",
  description:
    `Reads the \`${APP_SHORT_NAME}_refresh\` HttpOnly cookie. ` +
    "Rotates the refresh token (revokes old, issues new) and returns a fresh access token. " +
    "If the presented token was already revoked, the entire token family is invalidated (reuse detection).",
  request: {
    cookies: z.object({
      [`${APP_SHORT_NAME}_refresh`]: refreshCookie(
        "Opaque refresh token set by login",
      ),
    }),
  },
  responses: {
    200: {
      description: "New access token issued; new refresh cookie set",
      headers: REFRESH_COOKIE_HEADERS,
      content: {
        "application/json": {
          schema: RefreshResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/forgot-password",
  tags: ["Auth"],
  summary: "Request a password reset email",
  description:
    "Always responds 200 with a generic message to prevent email enumeration. " +
    "When the email matches a registered account, a single-use reset link is sent. " +
    "Tokens are valid for 15 minutes; subsequent requests invalidate any prior unused tokens.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: ForgotPasswordRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Generic acknowledgement",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    429: {
      description:
        "Too many requests for this address (RATE_LIMIT_PASSWORD_RESET_EMAIL_MAX per 15 minutes) or " +
        "from this client (RATE_LIMIT_PASSWORD_RESET_IP_MAX per hour). While the first one refuses, " +
        "the link in the newest email still works.",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/reset-password",
  tags: ["Auth"],
  summary: "Confirm password reset with a token",
  description:
    "Consumes a reset token sent via email and sets a new password. Returns a generic " +
    "400 for unknown, used, expired, or otherwise invalid tokens to avoid information leak. " +
    "A reset ends every session the user had: each refresh token issued before it answers 401 at " +
    "`POST /auth/refresh`. Caller must log in via /auth/login afterwards.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: ResetPasswordRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Password reset succeeded",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    429: {
      description: "Rate limit exceeded for password reset requests",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/verify-email",
  tags: ["Auth"],
  summary: "Verify email address with a token",
  description:
    "Accepts a single-use token from the verification email. Returns a generic " +
    "400 for unknown, used, or expired tokens (anti-enumeration). No JWT required.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: VerifyEmailRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Email successfully verified",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    429: {
      description: "Rate limit exceeded for email verification requests",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/resend-verification",
  tags: ["Auth"],
  summary: "Resend verification email",
  security: [{ BearerAuth: [] }],
  description:
    "Always returns 200 regardless of current verification status (anti-enumeration). " +
    "When the user is unverified, revokes any prior token and sends a fresh one. " +
    "Rate-limited per user email and IP address.",
  responses: {
    200: {
      description: "Generic acknowledgement",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    429: {
      description: "Rate limit exceeded for resend verification requests",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/switch-org",
  tags: ["Auth"],
  summary: "Switch active organization",
  description:
    "Switches the authenticated user's active organization context. " +
    `Needs the bearer access token and the caller's \`${APP_SHORT_NAME}_refresh\` HttpOnly cookie: ` +
    "without the cookie it answers 401. " +
    "Validates the user has an active membership in the target organization, " +
    "then rotates the caller's refresh token within its family, as `/auth/refresh` does, " +
    "and issues a new access token with the new `organizationId` claim and the new refresh cookie. " +
    "The user's other sessions are left as they are. " +
    "A cookie that was already rotated or revoked invalidates its entire token family (reuse detection).",
  security: [{ BearerAuth: [] }],
  request: {
    cookies: z.object({
      [`${APP_SHORT_NAME}_refresh`]: refreshCookie(
        "Opaque refresh token of the session being switched",
      ),
    }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: SwitchOrgRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Organization switched; new tokens issued",
      headers: REFRESH_COOKIE_HEADERS,
      content: {
        "application/json": {
          schema: RefreshResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/leave-org",
  tags: ["Auth"],
  summary: "Leave the active organization",
  description:
    "Ends the caller's own membership of the organization the access token is scoped to, whatever " +
    "their role. The body names it, and any other is answered 403. The last owner is refused with a " +
    "400: they make someone else an owner first. " +
    `Needs the bearer access token and the caller's \`${APP_SHORT_NAME}_refresh\` HttpOnly cookie: ` +
    "without the cookie it answers 401. " +
    "The caller's session goes on in the organization a sign-in would open, or in a new, empty one " +
    "that they own when this was their only one: the refresh token is rotated within its family, as " +
    "`/auth/switch-org` does, and `GET /organizations` marks the new one. " +
    "Their other sessions in the organization can no longer be used. The invites they sent there, " +
    "and one that waits for their own address, are deleted. What they recorded stays with the " +
    "organization. An access token issued for it stops working at once.",
  security: [{ BearerAuth: [] }],
  request: {
    cookies: z.object({
      [`${APP_SHORT_NAME}_refresh`]: refreshCookie(
        "Opaque refresh token of the session that goes on elsewhere",
      ),
    }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: LeaveOrgRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Left the organization; new tokens issued for the next one",
      headers: REFRESH_COOKIE_HEADERS,
      content: {
        "application/json": {
          schema: RefreshResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// The caller's sessions (ADR-0131)
const TOO_MANY_PASSWORD_PROOFS =
  "Too many wrong current passwords in this session (5 within 15 minutes, shared with " +
  "`POST /auth/change-password` and `POST /auth/change-email`), or too many requests " +
  "(RATE_LIMIT_USER_MAX per 15 minutes)";
const ENDED_SESSION =
  "An ended session cannot refresh or switch organization: its refresh cookie answers 401. An " +
  "access token already issued to it stays valid until it expires.";

registry.registerPath({
  method: "get",
  path: "/auth/sessions",
  tags: ["Auth"],
  summary: "List the caller's sessions",
  description:
    "The caller's open sessions, one per sign-in, across all their organizations: not ended, past " +
    "neither session limit, and signed in to with the current password. The caller's own comes " +
    "first, then the most recently used, at most 100. " +
    `The \`${APP_SHORT_NAME}_refresh\` HttpOnly cookie only says which one is the caller's; without ` +
    "it `isCurrent` is false on every entry.",
  security: [{ BearerAuth: [] }],
  request: {
    cookies: z.object({
      [`${APP_SHORT_NAME}_refresh`]: refreshCookie(
        "Opaque refresh token of the caller's session; without it, no entry is marked as theirs",
      ).optional(),
    }),
  },
  responses: {
    200: {
      description: "The caller's sessions",
      content: {
        "application/json": {
          schema: SessionListResponseSchema,
        },
      },
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/sessions/{id}/end",
  tags: ["Auth"],
  summary: "End one of the caller's sessions",
  description:
    "Asks for the current password, as `POST /auth/change-password` does, and shares its per-session " +
    "count of wrong ones. An id that is unknown, another user's, or of a session already ended " +
    "answers 404. " +
    ENDED_SESSION +
    " To end the session making the request, `POST /auth/logout` also clears its cookie.",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: EndSessionRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Session ended",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    429: {
      description: TOO_MANY_PASSWORD_PROOFS,
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/auth/sessions/end-others",
  tags: ["Auth"],
  summary: "End every session but the caller's",
  description:
    "Asks for the current password, as `POST /auth/change-password` does, and shares its per-session " +
    `count of wrong ones. Needs the caller's \`${APP_SHORT_NAME}_refresh\` HttpOnly cookie, which names ` +
    "the session that stays: without the cookie of an open session of the caller's it answers 401 and " +
    "ends nothing. The cookie is not rotated. " +
    ENDED_SESSION,
  security: [{ BearerAuth: [] }],
  request: {
    cookies: z.object({
      [`${APP_SHORT_NAME}_refresh`]: refreshCookie(
        "Opaque refresh token of the session that stays",
      ),
    }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: EndSessionRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Every other session ended",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    429: {
      description: TOO_MANY_PASSWORD_PROOFS,
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// Define paths for Organization Invites & Memberships
registry.registerPath({
  method: "post",
  path: "/organizations/{id}/invites",
  tags: ["Organizations"],
  summary: "Invite a user to the organization",
  description:
    "Sends an invitation email with a single-use token. " +
    "Only owners and admins can invite, and only once their own email address is verified: " +
    "an unverified inviter is answered 403. Inviting an address that already has a pending invite replaces it: " +
    "a new token and expiry, the email sent again, the earlier link no longer accepted, and the newer role applies. " +
    "An invite works only while its sender could still send it: it ends when they are removed, become a member, " +
    "or change or reset their password, and they then invite again. " +
    "An access token from before the sender's password change is answered 401. " +
    "A 409 means only that two invites for the same address raced.",
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid().openapi({
        description: "Organization ID",
        example: "123e4567-e89b-42d3-a456-426614174000",
      }),
    }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: CreateInviteRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Invitation sent successfully",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    429: {
      description:
        "Too many requests: the app-wide limit, the per-user limit, or too many invitations " +
        "from this user (RATE_LIMIT_INVITE_USER_MAX per hour)",
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/organizations/{id}/invites",
  tags: ["Organizations"],
  summary: "List the invites that wait for an answer",
  description:
    "Returns the organization's invites that can still be accepted, oldest first, with who sent each. " +
    "Only owners and admins can list them. An invite that was accepted or has expired is left out, and so is " +
    "one that ended because its sender changed or reset their password. The token of an invite is never returned. " +
    "Paged by cursor, 100 per page unless `limit` says fewer; follow `nextCursor` until it is null.",
  security: [{ BearerAuth: [] }],
  request: {
    query: MembershipPageQuerySchema,
    params: z.object({
      id: z.string().uuid().openapi({
        description: "Organization ID",
        example: "123e4567-e89b-42d3-a456-426614174000",
      }),
    }),
  },
  responses: {
    200: {
      description: "The invites that wait",
      content: {
        "application/json": {
          schema: WaitingInviteListResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/organizations",
  tags: ["Organizations"],
  summary: "List the caller's organizations",
  description:
    "Returns the organizations the authenticated user holds an active membership in, " +
    "oldest membership first, with the caller's role in each. `isCurrent` marks the " +
    "organization the access token is scoped to; pass any listed `organizationId` to " +
    "`POST /auth/switch-org`. Scoped to the caller: it never lists another user's " +
    "organizations. Paged by cursor, 100 per page unless `limit` says fewer; follow " +
    "`nextCursor` until it is null.",
  security: [{ BearerAuth: [] }],
  request: { query: MembershipPageQuerySchema },
  responses: {
    200: {
      description: "The caller's organizations",
      content: {
        "application/json": {
          schema: UserOrganizationListResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/organizations/{id}/members",
  tags: ["Organizations"],
  summary: "List organization members",
  description:
    "Returns the organization's memberships, of every status, with user details, " +
    "oldest first. Any member of the organization can call this endpoint. Paged by " +
    "cursor, 100 per page unless `limit` says fewer; follow `nextCursor` until it is null.",
  security: [{ BearerAuth: [] }],
  request: {
    query: MembershipPageQuerySchema,
    params: z.object({
      id: z.string().uuid().openapi({
        description: "Organization ID",
        example: "123e4567-e89b-42d3-a456-426614174000",
      }),
    }),
  },
  responses: {
    200: {
      description: "List of organization members",
      content: {
        "application/json": {
          schema: MemberListResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/invites/accept",
  tags: ["Organizations"],
  summary: "Accept an organization invite",
  description:
    "Accepts a pending invite using the raw token from the invitation email. " +
    "Returns a generic 400 for invalid, expired, or already-accepted tokens, and for an invite whose sender " +
    "may no longer invite (anti-enumeration).",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: AcceptInviteRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Invitation accepted",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "delete",
  path: "/invites/{id}",
  tags: ["Organizations"],
  summary: "Cancel an invite that waits",
  description:
    "Takes back an invite of the organization the access token is scoped to, whoever sent it. Only owners and " +
    "admins can cancel one. Its link then answers as an expired one, and the invited person is not told. " +
    "The address can be invited again. An invite that was already accepted, that belongs to another " +
    "organization, or that does not exist is answered 404.",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Invitation cancelled",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "patch",
  path: "/memberships/{id}",
  tags: ["Organizations"],
  summary: "Change a member's role",
  description:
    "Only organization owners can change roles, their own and another owner's included. Cannot " +
    "demote the last owner. Changing a role to member deletes the pending invites that person sent. " +
    "To make someone an owner, use `POST /memberships/{id}/make-owner`.",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: ChangeMemberRoleRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Member role updated successfully",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/memberships/{id}/make-owner",
  tags: ["Organizations"],
  summary: "Make a member an owner",
  description:
    "Only organization owners can. An organization may have several, and each may change or remove " +
    "the others. To hand one over, make someone an owner, then change your own role. Asks for the " +
    "current password, as `POST /auth/change-password` does, and shares its per-session count of " +
    "wrong ones. The new owner and every other owner are told by email. Someone who is an owner " +
    "already answers 200, and nothing changes.",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: MakeOwnerRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "The member is an owner",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    429: {
      description: TOO_MANY_PASSWORD_PROOFS,
      headers: RETRY_AFTER_HEADER,
      content: {
        "application/json": {
          schema: RateLimitErrorSchema,
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "delete",
  path: "/memberships/{id}",
  tags: ["Organizations"],
  summary: "Remove a member from the organization",
  description:
    "Only organization owners can remove members, other owners included. Cannot remove yourself: " +
    "use `POST /auth/leave-org` to leave. " +
    "Also deletes the pending invites that person sent, and the one to their own address. Someone " +
    "removed from their only organization gets a new, empty one that they own, so they can still " +
    "sign in.",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Member removed successfully",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// example-domain:start
// Define paths for Metric Categories
registry.registerPath({
  method: "post",
  path: "/metric-categories",
  tags: ["Metric Categories"],
  summary: "Create a new metric category",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: CreateMetricCategoryRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Metric category created successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricCategorySchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metric-categories",
  tags: ["Metric Categories"],
  summary: "Get all metric categories for the authenticated user",
  security: [{ BearerAuth: [] }],
  request: {
    query: MetricCategoryCursorQueryParamsSchema,
  },
  responses: {
    200: {
      description: "Cursor-based list of metric categories",
      content: {
        "application/json": {
          schema: successEnvelope(MetricCategoryCursorResponseSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metric-categories/{id}",
  tags: ["Metric Categories"],
  summary: "Get a single metric category by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Metric category details",
      content: {
        "application/json": {
          schema: successEnvelope(MetricCategorySchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "put",
  path: "/metric-categories/{id}",
  tags: ["Metric Categories"],
  summary: "Update a metric category by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    body: {
      content: {
        "application/json": {
          schema: UpdateMetricCategoryRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Metric category updated successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricCategorySchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "delete",
  path: "/metric-categories/{id}",
  tags: ["Metric Categories"],
  summary: "Delete a metric category by ID",
  description: "The metrics in the category stay, with a null `categoryId`.",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Metric category deleted successfully",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// Define paths for Metrics
registry.registerPath({
  method: "post",
  path: "/metrics",
  tags: ["Metrics"],
  summary: "Create a new metric",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: CreateMetricRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Metric created successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metrics",
  tags: ["Metrics"],
  summary: "Get all metrics for the authenticated user",
  security: [{ BearerAuth: [] }],
  request: {
    query: MetricCursorQueryParamsSchema,
  },
  responses: {
    200: {
      description: "Cursor-based list of metrics",
      content: {
        "application/json": {
          schema: successEnvelope(MetricCursorResponseSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metrics/{id}",
  tags: ["Metrics"],
  summary: "Get a single metric by ID",
  description:
    "`include` names the relations to load: `flat`, the default, loads none; `full` loads `category`, `settings` and `logs`; a comma list names some of them. A relation that is not loaded is null; loaded, `category` and `settings` are null when the metric has none, and `logs` is an empty array.",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    query: MetricDetailQueryParamsSchema,
  },
  responses: {
    200: {
      description: "Metric details",
      content: {
        "application/json": {
          schema: successEnvelope(MetricDetailResponseSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "put",
  path: "/metrics/{id}",
  tags: ["Metrics"],
  summary: "Update a metric by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    body: {
      content: {
        "application/json": {
          schema: UpdateMetricRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Metric updated successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "delete",
  path: "/metrics/{id}",
  tags: ["Metrics"],
  summary: "Delete a metric by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Metric deleted successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// Define paths for Metric Logs
registry.registerPath({
  method: "post",
  path: "/metric-logs",
  tags: ["Metric Logs"],
  summary: "Create a new metric log",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        "application/json": {
          schema: CreateMetricLogRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Metric log created successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricLogSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metric-logs",
  tags: ["Metric Logs"],
  summary: "Get all metric logs for the authenticated user",
  security: [{ BearerAuth: [] }],
  request: {
    query: MetricLogCursorQueryParamsSchema,
  },
  responses: {
    200: {
      description: "Cursor-based list of metric logs",
      content: {
        "application/json": {
          schema: successEnvelope(MetricLogCursorResponseSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metric-logs/stats",
  tags: ["Metric Logs"],
  summary: "Get aggregated statistics for metric logs",
  description:
    "Average, minimum and maximum of the caller's logs, for one metric or all of them. With startDate and/or endDate, only logs with startDate <= loggedAt < endDate are counted; an endDate at or before startDate is an empty range. No log in scope answers zeros.",
  security: [{ BearerAuth: [] }],
  request: {
    query: MetricLogStatsQuerySchema,
  },
  responses: {
    200: {
      description: "Aggregated statistics for the requested logs",
      content: {
        "application/json": {
          schema: successEnvelope(MetricLogStatsResponseSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metric-logs/{id}",
  tags: ["Metric Logs"],
  summary: "Get a single metric log by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    query: MetricIdRequiredQuerySchema,
  },
  responses: {
    200: {
      description: "Metric log details",
      content: {
        "application/json": {
          schema: successEnvelope(MetricLogSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "put",
  path: "/metric-logs/{id}",
  tags: ["Metric Logs"],
  summary: "Update a metric log by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    body: {
      content: {
        "application/json": {
          schema: UpdateMetricLogRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Metric log updated successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricLogSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "delete",
  path: "/metric-logs/{id}",
  tags: ["Metric Logs"],
  summary: "Delete a metric log by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Metric log deleted successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricLogSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/metrics/dummy",
  tags: ["Dummy Data"],
  summary: "Generate dummy metrics",
  description:
    "Creates `count` randomly generated metrics for the authenticated user in their active " +
    "organization and returns them. Inserts synchronously — unlike the metric-logs generator, " +
    "this does not enqueue work. Only available when `ENABLE_DUMMY_ENDPOINTS=true`.",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        "application/json": {
          schema: GenerateDummyMetricsRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Dummy metrics created",
      content: {
        "application/json": {
          schema: successEnvelope(z.array(MetricSchema)),
        },
      },
    },
    400: { $ref: "#/components/responses/BadRequestError" },
    401: { $ref: "#/components/responses/UnauthorizedError" },
    409: { $ref: "#/components/responses/ConflictError" },
    429: { $ref: "#/components/responses/TooManyRequestsError" },
    500: { $ref: "#/components/responses/InternalServerError" },
  },
});

registry.registerPath({
  method: "post",
  path: "/metric-categories/dummy",
  tags: ["Dummy Data"],
  summary: "Generate dummy metric categories",
  description:
    "Creates `count` randomly generated categories for the authenticated user in their active " +
    "organization and returns them. Inserts synchronously. Only available when " +
    "`ENABLE_DUMMY_ENDPOINTS=true`.",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        "application/json": {
          schema: GenerateDummyMetricCategoriesRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Dummy categories created",
      content: {
        "application/json": {
          schema: successEnvelope(z.array(MetricCategorySchema)),
        },
      },
    },
    400: { $ref: "#/components/responses/BadRequestError" },
    401: { $ref: "#/components/responses/UnauthorizedError" },
    409: { $ref: "#/components/responses/ConflictError" },
    429: { $ref: "#/components/responses/TooManyRequestsError" },
    500: { $ref: "#/components/responses/InternalServerError" },
  },
});

registry.registerPath({
  method: "post",
  path: "/metric-logs/{metricId}/dummy",
  // Tagged "Dummy Data" rather than "Metric Logs" so the Schemathesis tag selection in
  // tests/contract/schemathesis/scripts/run-local.js does not fuzz a data generator that
  // accepts count up to 1000 against the same database the contract fixtures rely on.
  tags: ["Dummy Data"],
  summary: "Enqueue dummy metric log generation",
  description:
    "Accepts a generation job and returns immediately with a `jobId`. " +
    "When `RABBITMQ_ENABLED=true` the inserts are processed asynchronously by the worker; " +
    "otherwise the logs are inserted synchronously before the response is returned. " +
    "Only available when `ENABLE_DUMMY_ENDPOINTS=true`.",
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      metricId: z.string().uuid().openapi({
        description: "ID of the metric to generate logs for",
        example: "55555555-eeee-4eee-8eee-000000000005",
      }),
    }),
    body: {
      content: {
        "application/json": {
          schema: GenerateDummyMetricLogsRequestSchema,
        },
      },
    },
  },
  responses: {
    202: {
      description: "Job accepted — logs will be inserted by the worker",
      content: {
        "application/json": {
          schema: successEnvelope(GenerateDummyMetricLogsResponseSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// Define paths for Metric Settings
registry.registerPath({
  method: "post",
  path: "/metric-settings",
  tags: ["Metric Settings"],
  summary: "Create new metric settings",
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        "application/json": {
          schema: CreateMetricSettingsRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Metric settings created successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricSettingsSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    409: {
      $ref: "#/components/responses/ConflictError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metric-settings",
  tags: ["Metric Settings"],
  summary: "Get all metric settings for the authenticated user",
  security: [{ BearerAuth: [] }],
  request: {
    query: MetricSettingsCursorQueryParamsSchema,
  },
  responses: {
    200: {
      description: "Cursor-based list of metric settings",
      content: {
        "application/json": {
          schema: successEnvelope(MetricSettingsCursorResponseSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/metric-settings/{id}",
  tags: ["Metric Settings"],
  summary: "Get single metric settings by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Metric settings details",
      content: {
        "application/json": {
          schema: successEnvelope(MetricSettingsSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "put",
  path: "/metric-settings/{id}",
  tags: ["Metric Settings"],
  summary: "Update metric settings by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    body: {
      content: {
        "application/json": {
          schema: UpdateMetricSettingsRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Metric settings updated successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricSettingsSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "delete",
  path: "/metric-settings/{id}",
  tags: ["Metric Settings"],
  summary: "Delete metric settings by ID",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Metric settings deleted successfully",
      content: {
        "application/json": {
          schema: SuccessResponseSchema,
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "patch",
  path: "/metric-settings/{id}/achieve",
  tags: ["Metric Settings"],
  summary: "Mark the goal of metric settings as achieved",
  description:
    "Sets `isAchieved`. Refused with 400 while `goalEnabled` is false, since there is no goal to " +
    "have reached. The mark belongs to that goal: an update that changes its type, value or time " +
    "frame, or turns goals off, sets `isAchieved` back to false.",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
  },
  responses: {
    200: {
      description: "Goal marked as achieved",
      content: {
        "application/json": {
          schema: successEnvelope(MetricSettingsSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "patch",
  path: "/metric-settings/{id}/display",
  tags: ["Metric Settings"],
  summary: "Update metric settings display options",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetByIdParamSchema,
    body: {
      content: {
        "application/json": {
          schema: UpdateDisplayOptionsRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Display options updated successfully",
      content: {
        "application/json": {
          schema: successEnvelope(MetricDisplayOptionsSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// Define paths for Trends
registry.registerPath({
  method: "get",
  path: "/metrics/{metricId}/trends",
  tags: ["Trends"],
  summary: "Get trend data for a specific metric",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetTrendParamsSchema,
  },
  responses: {
    200: {
      description: "Trend data for the metric",
      content: {
        "application/json": {
          schema: successEnvelope(TrendResponseSchema),
        },
      },
    },
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// Analytics paths
registry.registerPath({
  method: "get",
  path: "/analytics/dashboard",
  tags: ["Analytics"],
  summary: "Get aggregated dashboard visualizations",
  security: [{ BearerAuth: [] }],
  request: {
    query: DashboardVisualizationQueryParamsSchema,
    headers: conditionalRequestHeaders,
  },
  responses: {
    200: {
      description: "Dashboard visualization payload",
      headers: VALIDATOR_HEADERS,
      content: {
        "application/json": {
          schema: successEnvelope(DashboardVisualizationResponseSchema),
        },
      },
    },
    304: NOT_MODIFIED_RESPONSE,
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/analytics/metrics/{metricId}",
  tags: ["Analytics"],
  summary: "Get visualization data for a metric",
  security: [{ BearerAuth: [] }],
  request: {
    params: GetTrendParamsSchema,
    query: VisualizationQueryParamsSchema,
    headers: conditionalRequestHeaders,
  },
  responses: {
    200: {
      description: "Visualization payload for the requested metric",
      headers: VALIDATOR_HEADERS,
      content: {
        "application/json": {
          schema: successEnvelope(VisualizationResponseSchema),
        },
      },
    },
    304: NOT_MODIFIED_RESPONSE,
    400: {
      $ref: "#/components/responses/BadRequestError",
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    404: {
      $ref: "#/components/responses/NotFoundError",
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

// example-domain:end

registry.registerPath({
  method: "get",
  path: "/admin/_ping",
  tags: ["Admin"],
  summary: "Admin liveness probe",
  description:
    "Confirms the caller holds an admin or owner role in the active organization. Guarded by `authMiddleware` + `requireOrgRole('admin', 'owner')`.",
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: "Caller is an admin or owner of the active organization",
      content: {
        "application/json": {
          schema: z.object({
            status: z.literal("ok"),
            scope: z.literal("admin"),
          }),
        },
      },
    },
    401: {
      $ref: "#/components/responses/UnauthorizedError",
    },
    403: {
      $ref: "#/components/responses/ForbiddenError",
    },
  },
});

// The platform's probes (src/app.ts). They run ahead of the limiter and take no
// credentials, so they carry no 429 and no security; the contract gate does not
// fuzz the Health tag (openapi-contract-polish D-01).
const HEALTH_TAG = "Health";
const READINESS_CHECKS = z.object({
  db: z.enum(["ok", "fail"]),
  redis: z.enum(["ok", "fail"]),
});

registry.registerPath({
  method: "get",
  path: "/health",
  tags: [HEALTH_TAG],
  summary: "Liveness probe",
  description:
    "Answers 200 while the process serves requests. It checks no dependency.",
  responses: {
    200: {
      description: "The process is up",
      content: {
        "application/json": {
          schema: z.object({
            status: z.literal("ok"),
            environment: z.string().openapi({ example: "production" }),
            release: z.string().openapi({
              description:
                "`APP_RELEASE`, else the platform's commit, else `unknown`",
              example: "d985155",
            }),
            timestamp: z.string().datetime(),
          }),
        },
      },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/ready",
  tags: [HEALTH_TAG],
  summary: "Readiness probe",
  description:
    "Checks Postgres and Redis, each within 2 s. A result is held for 2 s, so it can lag by that much. With `REDIS_REQUIRED=false` the API serves without Redis, so a failed Redis check answers 200 with `degraded`. Not the error envelope: a 503 is a probe document.",
  responses: {
    200: {
      description:
        "Every required dependency answered; `degraded` when an optional one did not, and `checks` names it",
      content: {
        "application/json": {
          schema: z.object({
            status: z.enum(["ok", "degraded"]),
            checks: READINESS_CHECKS,
          }),
        },
      },
    },
    503: {
      description:
        "A required dependency failed or timed out; `checks` names which",
      content: {
        "application/json": {
          schema: z.object({
            status: z.literal("degraded"),
            checks: READINESS_CHECKS,
          }),
        },
      },
    },
    500: {
      $ref: "#/components/responses/InternalServerError",
    },
  },
});

const OPERATION_METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "patch",
  "head",
  "options",
  "trace",
] as const;
const SHARED_RATE_LIMIT_RESPONSE = {
  $ref: "#/components/responses/TooManyRequestsError",
};
// What express.json can answer on any operation behind it, whether or not the
// operation takes a body: a body sent to a GET is still read (#374 Z20).
const SHARED_PARSER_RESPONSES = {
  "400": { $ref: "#/components/responses/BadRequestError" },
  "413": { $ref: "#/components/responses/PayloadTooLargeError" },
  "415": { $ref: "#/components/responses/UnsupportedMediaTypeError" },
} as const;
const SHARED_SERVER_ERROR_RESPONSE = {
  $ref: "#/components/responses/InternalServerError",
};
const SHARED_NOT_MODIFIED_RESPONSE = {
  $ref: "#/components/responses/NotModified",
};

export const getOpenApiDocumentation = () => {
  const generator = new OpenApiGeneratorV31(registry.definitions);
  // Generate a full OpenAPI document from the registry, seeded with the base config.
  const document = generator.generateDocument(openApiDocument);

  // Ensure we preserve and merge base components (securitySchemes, responses, etc.)
  // with any components generated from Zod schemas (schemas, parameters, ...).
  const baseComponents = (openApiDocument.components ?? {}) as ComponentsObject;
  const generatedComponents = (document.components ?? {}) as ComponentsObject;

  document.components = {
    ...baseComponents,
    ...generatedComponents,
    schemas: {
      ...(baseComponents.schemas ?? {}),
      ...(generatedComponents.schemas ?? {}),
    },
    responses: {
      ...(baseComponents.responses ?? {}),
      ...(generatedComponents.responses ?? {}),
    },
    securitySchemes: {
      ...(baseComponents.securitySchemes ?? {}),
      ...(generatedComponents.securitySchemes ?? {}),
    },
    parameters: {
      ...(baseComponents.parameters ?? {}),
      ...(generatedComponents.parameters ?? {}),
    },
    headers: {
      ...(baseComponents.headers ?? {}),
      ...(generatedComponents.headers ?? {}),
    },
  } as ComponentsObject;

  // globalRateLimiter is mounted before every router, so every operation can
  // answer 429. Added here, once: when each registerPath call was left to write
  // it, 40 of 47 did not. An operation with a limiter of its own keeps the
  // description it wrote. scripts/validate-openapi.ts fails if one has none.
  // The probes are the exception: they run ahead of the limiter.
  //
  // express.json reads a body sent to any operation behind it, one that
  // declares none included, and answers an oversized body with 413, an
  // unsupported charset or encoding with 415 and malformed JSON with 400
  // (openapi-contract-polish D-03, #374 Z20). The probes are ahead of it.
  // errorHandler is last, so any operation can answer 500. Added here for the
  // same reason as the 429; an operation's own text is kept (ADR-0118).
  //
  // Express puts an ETag on every 200 and answers a matching If-None-Match with
  // 304, on any GET, the probes included (#436 J25).
  for (const pathItem of Object.values(document.paths ?? {})) {
    for (const method of OPERATION_METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;
      operation.responses ??= {};
      if (!operation.tags?.includes(HEALTH_TAG)) {
        operation.responses["429"] ??= SHARED_RATE_LIMIT_RESPONSE;
        for (const [status, response] of Object.entries(
          SHARED_PARSER_RESPONSES,
        )) {
          operation.responses[status] ??= response;
        }
      }
      operation.responses["500"] ??= SHARED_SERVER_ERROR_RESPONSE;
      if (method === "get") {
        operation.responses["304"] ??= SHARED_NOT_MODIFIED_RESPONSE;
      }
    }
  }

  return document;
};
