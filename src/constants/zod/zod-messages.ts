import { USERNAME_RULE } from "@/shared/constants/username-rule.js";
import {
  EMAIL_RULE,
  NEW_PASSWORD_RULE,
} from "@/shared/constants/credential-rules.js";

export const ZodMessages = {
  common: {
    invalidUUID: "Invalid UUID",
    invalidDate: "Invalid date format",
    dateOutOfRange: "Must be in years 1 to 9999, in UTC",
    positiveNumber: "Must be a positive number",
    searchQueryMin: "Search query must be at least 1 character",
    queryInteger: "Must be a whole number written in digits",
    queryNumber: "Must be a number written in digits, such as 12.5",
    invalidCursor: "Invalid cursor",
    fieldRequired: "Provide at least one field to update.",
  },
  api: {
    minLength: (field: string, min: number) =>
      `${field} must be at least ${min} characters long.`,
    maxLength: (field: string, max: number) =>
      `${field} must be at most ${max} characters long.`,
    invalidEmail: "Invalid email address.",
    invalidUUID: (field: string) => `Invalid ${field} format.`,
    positiveNumber: (field: string) => `${field} must be a positive number.`,
    invalidAuthHeader: 'Authorization header must start with "Bearer ".',
  },
  user: {
    usernameMin: USERNAME_RULE.messages.min,
    usernameMax: USERNAME_RULE.messages.max,
    usernameCharacters: USERNAME_RULE.messages.characters,
    emailInvalid: "Invalid email address",
    emailMax: EMAIL_RULE.messages.max,
    // Login's own minimum; a new password has a higher one (#467, ADR-0129).
    passwordMin: "Password must be at least 6 characters",
    newPasswordMin: NEW_PASSWORD_RULE.messages.min,
    passwordMaxBytes: NEW_PASSWORD_RULE.messages.maxBytes,
    passwordConfirmMin: NEW_PASSWORD_RULE.messages.confirmationMin,
    passwordMismatch: "Passwords do not match",
    currentPasswordRequired: "Current password is required",
    passwordChangedElsewhere:
      "The password is changed with POST /auth/change-password",
    emailNotChangedHere: "The email is changed with POST /auth/change-email",
    emailChangeTokenRequired: "Email change token is required",
    verificationTokenRequired: "Verification token is required",
    invitationTokenRequired: "Invitation token is required",
  },
  // example-domain:start
  metricCategory: {
    invalidId: "Invalid Metric Category ID",
    nameRequired: "Name is required",
    colorRequired: "Color is required",
    iconRequired: "Icon is required",
    nameTooLong: "Name exceeds length limit",
    invalidCharacters: "Contains invalid characters",
    colorTooLong: "Color exceeds length limit",
    iconTooLong: "Icon exceeds length limit",
  },
  metric: {
    nameRequired: "Name is required",
    nameTooLong: "Name exceeds length limit",
    unitRequired: "Unit is required",
    unitTooLong: "Unit exceeds length limit",
    descriptionTooLong: "Description exceeds length limit",
    invalidCharacters: "Contains invalid characters",
    invalidCategoryId: "Invalid categoryId",
    invalidOriginalMetricId: "Invalid originalMetricId",
    invalidMetricId: "Invalid Metric ID",
    invalidInclude:
      "include must be 'flat' | 'full' or a CSV of: settings,category,logs",
  },
  metricSettings: {
    invalidGoalValue: "Goal value must be a valid number",
    goalValuePositive: "Goal value must be greater than 0",
    invalidGoalType: "Invalid goal type",
    invalidAlertThreshold: "Alert threshold must be a valid number",
    alertThresholdMin: "Alert threshold must be at least 0",
    alertThresholdMax: "Alert threshold must be at most 100",
    invalidMetricId: "Invalid metric ID",
    invalidMetricSettingsId: "Invalid metric settings ID",
    invalidDisplayOptions: "Display options contain invalid characters",
    displayOptionTooLong: "A display option must be at most 64 characters",
    displayOptionRequired:
      "Provide at least one display option field to update.",
    startDateRequired: "startDate is required when timeFrameEnabled is true.",
    deadlineDateRequired:
      "deadlineDate is required when timeFrameEnabled is true.",
    // An update that turns the time frame on carries both dates itself.
    startDateInRequest:
      "Include startDate when enabling time frame (timeFrameEnabled=true) in this request.",
    deadlineDateInRequest:
      "Include deadlineDate when enabling time frame (timeFrameEnabled=true) in this request.",
    deadlineAfterStart: "deadlineDate must be on a later day than startDate.",
  },
  metricLog: {
    invalidId: "Invalid Metric Log ID",
    invalidMetricId: "Invalid Metric ID",
    logValueRequired: "Log value is required",
    logValueNonNegative: "Log value must be non-negative",
    logValueFinite: "Log value must be a finite number",
    logValueTooLarge: "Log value exceeds the supported range",
    logTypeInvalid: "Invalid log type",
    logDateInvalid: "Invalid date format",
  },
  analytics: {
    invalidStartDate: "Invalid start date format",
    invalidEndDate: "Invalid end date format",
    invalidStartTimestamp: "Invalid start ISO timestamp",
    invalidEndTimestamp: "Invalid end ISO timestamp",
    startRequired: "Provide start when end is supplied.",
    endRequired: "Provide end when start is supplied.",
    endAfterStart: "end must be after start",
    lastOrRange: "Provide either last or start/end, not both.",
    invalidLast: "Use format like 7d, 30d, 12m, 1y",
    lastTooLarge: "Relative range is too large.",
    tooManyBuckets: (bucket: string, estimate: number, max: number) =>
      `Range too large for ${bucket} (~${estimate} buckets, max=${max})`,
    invalidTimeZone: "Invalid IANA time zone",
    invalidMetricId: "Invalid metric ID format",
  },
  // example-domain:end
  passwordReset: {
    tokenRequired: "Reset token is required",
  },
};
