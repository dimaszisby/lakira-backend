/**
 * The login lockout's count (ADR-0032, ADR-0116). `LoginUser` reserves each attempt
 * before it judges it, so parallel guesses cannot outrun the count (#386), and the
 * reservation refuses with a `TooManyAttemptsError` past the threshold. A verified
 * password clears the count, so only wrong guesses keep counting. A completed reset
 * clears it as well, since they were at the password it replaced (ADR-0148). The
 * adapter decides how the count is stored.
 */
export interface LoginAttemptsPort {
  /** Counts this attempt; throws `TooManyAttemptsError` past the threshold. */
  reserve(email: string): Promise<void>;
  reset(email: string): Promise<void>;
}
