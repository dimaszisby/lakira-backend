/**
 * Whose attempts are counted: the user's, in one session. A user's sessions are counted
 * apart, so none can use up another's count (ADR-0148). An access token signed before
 * it named its session has none, and those of one user share a count.
 */
export type CredentialAttemptSubject = {
  userId: string;
  sessionId: string | null;
};

/**
 * The count of current-password attempts at the credential routes, per session
 * (credential-changes D-04, ADR-0116, ADR-0148). `ConfirmCurrentPassword` reserves
 * each attempt before it judges it, refused with a `TooManyAttemptsError` past the
 * limit, and clears the count when the password is right. A wrong one stays
 * counted.
 */
export interface CredentialAttemptsPort {
  /** Counts this attempt; throws `TooManyAttemptsError` past the threshold. */
  reserve(subject: CredentialAttemptSubject): Promise<void>;
  reset(subject: CredentialAttemptSubject): Promise<void>;
}
