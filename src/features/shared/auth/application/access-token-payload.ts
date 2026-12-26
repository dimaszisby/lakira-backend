import type { AuthUser } from "../domain/entities/AuthUser.js";
import type { TokenPayload } from "./ports/TokenProvider.js";

/**
 * What an access token says of its user, for every use case that signs one: a sign-in, a
 * registration, a refresh and an organization switch (#437 J49).
 */
export const accessTokenPayload = (
  user: AuthUser,
  organizationId: string,
): TokenPayload => ({
  id: user.id,
  email: user.email,
  username: user.username,
  organizationId,
  // A session opened under an older password ends at its next refresh (ADR-0109).
  pv: user.passwordVersion,
});
