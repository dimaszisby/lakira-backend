import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { PasswordResetToken } from "../entities/PasswordResetToken.js";

export type CreatePasswordResetTokenDTO = {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
};

export interface PasswordResetTokenRepository {
  findByTokenHash(tokenHash: string): Promise<PasswordResetToken | null>;
  create(
    data: CreatePasswordResetTokenDTO,
    tx?: PersistenceTransaction,
  ): Promise<PasswordResetToken>;
  /**
   * Spends every unused link the user has, in one conditional update, and is
   * true when this link was among them and unexpired: of two racing resets, or
   * a reset racing a confirmed email change, one gets false (#351,
   * credential-changes D-11). The user's other links go with it (#373 Z3). One
   * statement, shaped as `invalidateAllForUser`, so a reset and a racing
   * request take the user's link rows in the same order.
   */
  spendVoidingOthers(
    id: string,
    userId: string,
    now: Date,
    tx?: PersistenceTransaction,
  ): Promise<boolean>;
  invalidateAllForUser(
    userId: string,
    now?: Date,
    tx?: PersistenceTransaction,
  ): Promise<void>;
}
