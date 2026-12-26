import {
  NotFoundError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import logger from "@/utils/logger.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { TokenHasher } from "../ports/TokenHasher.js";
import { ConfirmCurrentPassword } from "./ConfirmCurrentPassword.js";

export type EndOtherSessionsInput = {
  userId: string;
  /** The session the access token names, whose wrong passwords are counted (ADR-0148). */
  callerSessionId: string | null;
  /** The caller's refresh cookie: names the one session that stays. */
  rawRefreshToken: string;
  currentPassword: string;
};

/**
 * Ends every session of the user but the caller's, once they give their current
 * password (ADR-0131).
 */
export class EndOtherSessions {
  constructor(
    private refreshTokenRepo: RefreshTokenRepository,
    private userRepo: UserRepository,
    private tokenHasher: TokenHasher,
    private confirmCurrentPassword: ConfirmCurrentPassword,
    private tx: TransactionPort,
  ) {}

  async execute(input: EndOtherSessionsInput): Promise<void> {
    const user = await this.userRepo.findById(input.userId);
    if (!user) throw new NotFoundError("User not found");

    // Before the password, so a dead cookie spends no attempt. Without a session of the
    // caller's to keep, "the others" would be all of them.
    const own = await this.refreshTokenRepo.findByTokenHash(
      this.tokenHasher.hash(input.rawRefreshToken),
    );
    if (
      !own ||
      !(await this.refreshTokenRepo.isFamilyOpen(own.familyId, user.id))
    ) {
      throw new UnauthorizedError("Unauthorized: Session ended");
    }

    await this.confirmCurrentPassword.execute({
      user,
      sessionId: input.callerSessionId,
      currentPassword: input.currentPassword,
    });

    const open = await this.refreshTokenRepo.findOpenFamilyIds(
      user.id,
      new Date(),
    );
    const others = open.filter((familyId) => familyId !== own.familyId);

    // Each through its family's lock, so one that is refreshing now ends too: a single
    // UPDATE misses the token it is issuing, and no password version changes here to
    // refuse it later (ADR-0109). Each in a transaction of its own, since a family's
    // lock is taken with no other held (ADR-0124). A failure part way leaves the rest
    // open, and asking again ends them.
    for (const familyId of others) {
      await this.tx.runInTransaction((tx) =>
        this.refreshTokenRepo.revokeFamily(familyId, tx),
      );
    }
    logger.info("auth.sessions.revoked", {
      userId: user.id,
      reason: "others_ended_by_user",
      count: others.length,
    });
  }
}
