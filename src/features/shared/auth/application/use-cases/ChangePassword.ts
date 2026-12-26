import {
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import logger from "@/utils/logger.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import { PasswordResetTokenRepository } from "../../domain/repositories/PasswordResetTokenRepository.js";
import { EmailChangeTokenRepository } from "../../domain/repositories/EmailChangeTokenRepository.js";
import { PasswordHasher } from "../ports/PasswordHasher.js";
import { ScheduleAccountNotice } from "./ScheduleAccountNotice.js";
import { IssueRefreshToken } from "./IssueRefreshToken.js";
import {
  CURRENT_PASSWORD_INCORRECT,
  ConfirmCurrentPassword,
} from "./ConfirmCurrentPassword.js";

export const PASSWORD_UNCHANGED =
  "The new password must differ from the current one";

export type ChangePasswordInput = {
  userId: string;
  /** The session the access token names, whose wrong passwords are counted (ADR-0148). */
  callerSessionId: string | null;
  /** The organization of the session making the change, which it re-issues. */
  organizationId: string;
  userAgent?: string | null;
  ip?: string | null;
  currentPassword: string;
  password: string;
};

export type ChangePasswordResult = {
  /**
   * The session making the change continues on this refresh token, with its limits
   * counted again: the user has just given their password (ADR-0130).
   */
  rawRefreshToken: string;
  refreshExpiresAt: Date;
};

export type ChangePasswordDeps = {
  now?: () => Date;
};

/**
 * `POST /auth/change-password` (credential-changes D-01). Asks for the current
 * password, then ends every session the user has and issues this one a new
 * refresh token, as ADR-0097 decided.
 */
export class ChangePassword {
  constructor(
    private userRepo: UserRepository,
    private resetTokenRepo: PasswordResetTokenRepository,
    private refreshTokenRepo: RefreshTokenRepository,
    private hasher: PasswordHasher,
    private issueRefreshToken: IssueRefreshToken,
    private confirmCurrentPassword: ConfirmCurrentPassword,
    private tx: TransactionPort,
    private emailChangeTokenRepo: EmailChangeTokenRepository,
    private scheduleAccountNotice: ScheduleAccountNotice,
    private deps: ChangePasswordDeps = {},
  ) {}

  async execute(input: ChangePasswordInput): Promise<ChangePasswordResult> {
    const user = await this.userRepo.findById(input.userId);
    if (!user) throw new NotFoundError("User not found");

    await this.confirmCurrentPassword.execute({
      user,
      sessionId: input.callerSessionId,
      currentPassword: input.currentPassword,
    });

    if (await this.hasher.compare(input.password, user.passwordHash)) {
      throw new ValidationError(PASSWORD_UNCHANGED, { field: "password" });
    }

    // Hashed before the transaction opens: bcrypt is slow, and a connection
    // held across it is one the pool cannot lend.
    const passwordHash = await this.hasher.hash(input.password);
    user.setPasswordHash(passwordHash);
    const now = this.deps.now ? this.deps.now() : new Date();

    // ADR-0097's order: sessions end before the user row is written, so a
    // concurrent refresh cannot deadlock with it, and the new token is issued
    // last, or it would be revoked with the rest. A reset link sent before the
    // change is spent with it (credential-changes AC-5). Before all of it, a
    // pending email change is cancelled (D-09), so this path, a reset and a
    // confirmation all lock email-change rows ahead of the user's.
    const session = await this.tx.runInTransaction(async (tx) => {
      await this.emailChangeTokenRepo.supersedeAllForUser(user.id, now, tx);
      await this.refreshTokenRepo.revokeAllForUser(user.id, now, tx);
      // The save bumps the password version (ADR-0109); this session takes the new
      // one, so it is the only session that can refresh after the change.
      const saved = await this.userRepo.save(user, tx);
      // The current password was checked against the hash read before this
      // transaction. A reset or another change that committed since bumped the
      // version too, and this save would silently undo it: refuse, as for a wrong
      // current password, and roll everything back (#387 review M2).
      if (saved.passwordVersion !== user.passwordVersion + 1) {
        throw new ValidationError(CURRENT_PASSWORD_INCORRECT, {
          field: "currentPassword",
        });
      }
      await this.resetTokenRepo.invalidateAllForUser(user.id, now, tx);
      const { rawToken, refreshToken } =
        await this.issueRefreshToken.executeInTransaction(
          {
            userId: user.id,
            passwordVersion: saved.passwordVersion,
            organizationId: input.organizationId,
            userAgent: input.userAgent,
            ip: input.ip,
          },
          tx,
        );
      return {
        rawRefreshToken: rawToken,
        refreshExpiresAt: refreshToken.expiresAt,
      };
    });

    logger.info("auth.sessions.revoked", {
      userId: user.id,
      reason: "password_change",
    });
    // After the commit, so the notice never reports a change that rolled back (AC-10).
    await this.scheduleAccountNotice.execute({
      userId: user.id,
      notice: "password_changed",
    });
    return session;
  }
}
