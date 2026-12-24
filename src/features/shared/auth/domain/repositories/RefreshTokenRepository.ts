import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { RefreshToken } from "../entities/RefreshToken.js";

export interface RefreshTokenRepository {
  save(token: RefreshToken, tx?: PersistenceTransaction): Promise<void>;
  /**
   * The token, once this transaction holds its family's lock: until it ends, no other
   * rotation and no `revokeFamily` acts on the family (ADR-0124).
   */
  findByTokenHashForUpdate(
    hash: string,
    tx: PersistenceTransaction,
  ): Promise<RefreshToken | null>;
  findByTokenHash(hash: string): Promise<RefreshToken | null>;
  /**
   * When the family's session was signed in to: the issue date of its first token
   * (ADR-0130). A cleanup of old rows deletes whole ended families, never the first
   * tokens of a live one. The family must exist.
   */
  familyStartedAt(familyId: string, tx: PersistenceTransaction): Promise<Date>;
  /**
   * Ends the family: takes its lock, then revokes every live token, one a rotation
   * issued while this waited included (ADR-0124). The lock is held until `tx` ends,
   * so a transaction is required.
   */
  revokeFamily(
    familyId: string,
    tx: PersistenceTransaction,
    now?: Date,
  ): Promise<void>;
  /** Every unrevoked token of the user, in one statement: ends all their sessions (ADR-0097). */
  revokeAllForUser(
    userId: string,
    now?: Date,
    tx?: PersistenceTransaction,
  ): Promise<void>;
}
