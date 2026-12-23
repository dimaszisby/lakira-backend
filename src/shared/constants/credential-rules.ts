/**
 * Credential limits (#317 Y10, kit D-04, ADR-0111).
 *
 * An email is at most 254 characters, the longest a path can carry (RFC 5321);
 * longer, it reached the VARCHAR(255) column and answered 500.
 *
 * A new password is at most 72 bytes in UTF-8: bcrypt ignores everything past
 * that, so a longer one was silently cut. Only a new password is held to it, on
 * register, change and reset; login takes any length, so a password set before
 * the cap still signs in.
 *
 * A new password is at least 8 characters (#467, ADR-0129), on the same three
 * routes. Login keeps its own minimum of 6, so one set before still signs in.
 */
export const EMAIL_RULE = {
  max: 254,
  messages: { max: "Email must be at most 254 characters" },
} as const;

export const NEW_PASSWORD_RULE = {
  min: 8,
  maxBytes: 72,
  messages: {
    min: "Password must be at least 8 characters",
    confirmationMin: "Password confirmation must be at least 8 characters",
    maxBytes: "Password must be at most 72 bytes",
  },
} as const;

/** A password's length as bcrypt counts it: bytes in UTF-8. */
export const passwordBytes = (value: string): number =>
  new TextEncoder().encode(value).length;
