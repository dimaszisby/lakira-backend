export interface TokenPayload {
  id: string;
  email: string;
  username: string;
  organizationId: string;
  /** The password version the session holds (ADR-0109). */
  pv: number;
  /** The session it belongs to, by its token family's id (ADR-0148). */
  sid: string;
}

export interface TokenClaims {
  userId: string;
  email: string;
  organizationId: string | null;
  /** The password version the token was signed under; 0 for a token signed before it existed. */
  passwordVersion: number;
  /** The session the token names; null for one signed before it named any. */
  sessionId: string | null;
  iat: number;
  exp: number;
}

export interface TokenProvider {
  sign(payload: TokenPayload): string;
  verify(token: string): Promise<TokenClaims>;
}
