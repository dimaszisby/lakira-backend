import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { EmailVerificationToken } from "../entities/EmailVerificationToken.js";

export type CreateEmailVerificationTokenDTO = {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
};

export interface EmailVerificationTokenRepository {
  save(
    data: CreateEmailVerificationTokenDTO,
    tx?: PersistenceTransaction,
  ): Promise<EmailVerificationToken>;
  findByTokenHash(hash: string): Promise<EmailVerificationToken | null>;
  revokeAllForUser(
    userId: string,
    now?: Date,
    tx?: PersistenceTransaction,
  ): Promise<void>;
  /**
   * Spends the link if it is still unused and unexpired, in one conditional
   * update. True when this call spent it: of two racing verifications, or a
   * verification racing a confirmed email change that revoked it, one gets
   * false (#373 Z2).
   */
  spend(id: string, now: Date, tx?: PersistenceTransaction): Promise<boolean>;
}
