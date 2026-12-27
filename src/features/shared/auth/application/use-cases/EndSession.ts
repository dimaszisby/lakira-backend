import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import logger from "@/utils/logger.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { ConfirmCurrentPassword } from "./ConfirmCurrentPassword.js";

export type EndSessionInput = {
  userId: string;
  /** The session the access token names, whose wrong passwords are counted (ADR-0148). */
  callerSessionId: string | null;
  /** A session's id as the list gives it: its token family's. */
  sessionId: string;
  currentPassword: string;
};

/**
 * Ends one of the user's sessions, their own included, once they give their current
 * password (ADR-0131). An access token it holds lives out its TTL, as after any other
 * ending (ADR-0097).
 */
export class EndSession {
  constructor(
    private refreshTokenRepo: RefreshTokenRepository,
    private userRepo: UserRepository,
    private confirmCurrentPassword: ConfirmCurrentPassword,
    private tx: TransactionPort,
  ) {}

  async execute(input: EndSessionInput): Promise<void> {
    const user = await this.userRepo.findById(input.userId);
    if (!user) throw new NotFoundError("User not found");

    await this.confirmCurrentPassword.execute({
      user,
      sessionId: input.callerSessionId,
      currentPassword: input.currentPassword,
    });

    // One answer for an unknown id, an ended session and someone else's, so an id tells
    // nothing about another user. A family never changes hands, so this needs no lock.
    const isOpen = await this.refreshTokenRepo.isFamilyOpen(
      input.sessionId,
      user.id,
    );
    if (!isOpen) throw new NotFoundError("Session not found");

    await this.tx.runInTransaction((tx) =>
      this.refreshTokenRepo.revokeFamily(input.sessionId, tx),
    );
    logger.info("auth.sessions.revoked", {
      userId: user.id,
      familyId: input.sessionId,
      reason: "ended_by_user",
    });
  }
}
