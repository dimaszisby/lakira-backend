/**
 * The per-user count of current-password attempts at the credential routes
 * (credential-changes D-04, ADR-0116). `ConfirmCurrentPassword` reserves each
 * attempt before it judges it, refused with a `TooManyAttemptsError` past the
 * limit, and clears the count when the password is right. A wrong one stays
 * counted.
 */
export interface CredentialAttemptsPort {
  /** Counts this attempt; throws `TooManyAttemptsError` past the threshold. */
  reserve(userId: string): Promise<void>;
  reset(userId: string): Promise<void>;
}
