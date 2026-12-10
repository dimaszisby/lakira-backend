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
 */
export const EMAIL_RULE = {
  max: 254,
  messages: { max: "Email must be at most 254 characters" },
} as const;

export const NEW_PASSWORD_RULE = {
  maxBytes: 72,
  messages: { maxBytes: "Password must be at most 72 bytes" },
} as const;

/** A password's length as bcrypt counts it: bytes in UTF-8. */
export const passwordBytes = (value: string): number =>
  new TextEncoder().encode(value).length;
