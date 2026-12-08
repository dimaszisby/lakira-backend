/**
 * Clears the login lockout's count (ADR-0032). The HTTP edge counts every attempt
 * before it is judged and answers 429 past the threshold, with `Retry-After` (#386);
 * `LoginUser` clears the count once a password is verified, so only wrong guesses
 * keep counting. The adapter decides how the count is stored.
 */
export interface LoginAttemptsPort {
  reset(email: string): Promise<void>;
}
