import { ValidationError } from "@/shared/domain/errors/DomainError.js";
import { AuthUser } from "../../domain/entities/AuthUser.js";
import { PasswordHasher } from "../ports/PasswordHasher.js";
import { CredentialAttemptsPort } from "../ports/CredentialAttemptsPort.js";

export const CURRENT_PASSWORD_INCORRECT = "Current password is incorrect";

type Input = {
  user: AuthUser;
  /** The session that asks, whose count a wrong password adds to (ADR-0148). */
  sessionId: string | null;
  currentPassword: string;
};

/**
 * The proof a credential change asks for (credential-changes D-01). One place,
 * so a later "confirm once" step can replace it without touching the routes.
 * A wrong password is a 400 on the field, never a 401: the frontend's proxy
 * reads a 401 as a dead session and signs the user out.
 */
export class ConfirmCurrentPassword {
  constructor(
    private hasher: PasswordHasher,
    private attempts: CredentialAttemptsPort,
  ) {}

  async execute({ user, sessionId, currentPassword }: Input): Promise<void> {
    // Counted before it is judged, so parallel guesses cannot outrun the count;
    // past the limit this refuses with no comparison (ADR-0116). A miss then
    // needs no write, and a hit clears the count.
    const subject = { userId: user.id, sessionId };
    await this.attempts.reserve(subject);

    const matches = await this.hasher.compare(
      currentPassword,
      user.passwordHash,
    );
    if (!matches) {
      throw new ValidationError(CURRENT_PASSWORD_INCORRECT, {
        field: "currentPassword",
      });
    }
    await this.attempts.reset(subject);
  }
}
