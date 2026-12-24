import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import type { SessionLimits } from "../../domain/entities/RefreshToken.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { TokenHasher } from "../ports/TokenHasher.js";

/** What one answer holds. Ending the others ends every one, listed or not. */
export const MAX_LISTED_SESSIONS = 100;

export type SessionDTO = {
  /** The token family's id: names the session, and proves nothing. */
  id: string;
  startedAt: string;
  /** Its last sign-in, refresh or switch: a call with an access token leaves no trace. */
  lastUsedAt: string;
  /** As the client sent it: text of the client's choosing. */
  userAgent: string | null;
  isCurrent: boolean;
};

export type ListSessionsInput = {
  userId: string;
  /** The caller's refresh cookie, spent or not: only names which session is theirs. */
  rawRefreshToken?: string;
};

/**
 * The user's open sessions, in every organization: not ended, past no limit and from the
 * current password. The caller's own first, then the most recently used (ADR-0131).
 */
export class ListSessions {
  constructor(
    private refreshTokenRepo: RefreshTokenRepository,
    private userRepo: UserRepository,
    private tokenHasher: TokenHasher,
    private limits: SessionLimits,
  ) {}

  async execute(input: ListSessionsInput): Promise<SessionDTO[]> {
    const user = await this.userRepo.findById(input.userId);
    if (!user) throw new NotFoundError("User not found");

    const presented = input.rawRefreshToken
      ? await this.refreshTokenRepo.findByTokenHash(
          this.tokenHasher.hash(input.rawRefreshToken),
        )
      : null;
    // Another user's cookie matches none of this user's sessions.
    const ownFamilyId = presented?.familyId ?? null;

    const now = new Date();
    const tokens = await this.refreshTokenRepo.findLiveByUser(user.id, {
      passwordVersion: user.passwordVersion,
      now,
      limit: MAX_LISTED_SESSIONS,
      firstFamilyId: ownFamilyId,
    });
    const starts = await this.refreshTokenRepo.familiesStartedAt(
      tokens.map((token) => token.familyId),
    );

    return tokens.flatMap((token) => {
      const startedAt = starts.get(token.familyId) ?? token.issuedAt;
      // Judged by today's limits, as a refresh is: a token from before a limit was set
      // or lowered was stored with a later end (ADR-0130).
      if (token.isPastLimits(startedAt, this.limits, now)) return [];
      return [
        {
          id: token.familyId,
          startedAt: startedAt.toISOString(),
          lastUsedAt: token.issuedAt.toISOString(),
          userAgent: token.userAgent,
          isCurrent: token.familyId === ownFamilyId,
        },
      ];
    });
  }
}
