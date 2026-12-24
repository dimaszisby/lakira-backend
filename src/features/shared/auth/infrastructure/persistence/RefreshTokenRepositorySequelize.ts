import { Op, QueryTypes, Transaction } from "sequelize";
import sequelize from "@/config/db.js";
import { models } from "@/infrastructure/db/models.js";
import { RefreshToken } from "../../domain/entities/RefreshToken.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { toDomainRefreshToken } from "../mappers/RefreshTokenMapper.js";
import type { RefreshToken as RefreshTokenModel } from "./models/refresh-token.sequelize.js";

// One rotation or end of a family at a time (ADR-0124). The family is locked, not its
// rows, since a rotation adds one; and first, so the rows read are what the last holder
// left.
const FAMILY_LOCK =
  "pg_advisory_xact_lock(hashtextextended('refresh_family:' || family_id::text, 0))";

export class RefreshTokenRepositorySequelize implements RefreshTokenRepository {
  async save(token: RefreshToken, tx?: PersistenceTransaction): Promise<void> {
    await models.RefreshToken.upsert(
      {
        id: token.id,
        userId: token.userId,
        organizationId: token.organizationId,
        familyId: token.familyId,
        tokenHash: token.tokenHash,
        issuedAt: token.issuedAt,
        expiresAt: token.expiresAt,
        revokedAt: token.revokedAt,
        replacedById: token.replacedById,
        userAgent: token.userAgent,
        ip: token.ip,
        passwordVersion: token.passwordVersion,
      },
      { transaction: tx as Transaction | undefined },
    );
  }

  async findByTokenHash(hash: string): Promise<RefreshToken | null> {
    const row = await models.RefreshToken.findOne({
      where: { tokenHash: hash },
    });
    return row ? toDomainRefreshToken(row) : null;
  }

  async findByTokenHashForUpdate(
    hash: string,
    tx: PersistenceTransaction,
  ): Promise<RefreshToken | null> {
    const transaction = tx as Transaction;
    const locked = await sequelize.query(
      `SELECT ${FAMILY_LOCK} FROM refresh_tokens WHERE token_hash = :hash`,
      { replacements: { hash }, type: QueryTypes.SELECT, transaction },
    );
    // Nothing is returned unlocked, not even a row stored since that statement.
    if (locked.length === 0) return null;
    const row = await models.RefreshToken.findOne({
      where: { tokenHash: hash },
      lock: Transaction.LOCK.UPDATE,
      transaction,
    });
    return row ? toDomainRefreshToken(row) : null;
  }

  async familyStartedAt(
    familyId: string,
    tx: PersistenceTransaction,
  ): Promise<Date> {
    return models.RefreshToken.min<Date, RefreshTokenModel>("issuedAt", {
      where: { familyId },
      transaction: tx as Transaction,
    });
  }

  async revokeFamily(
    familyId: string,
    tx: PersistenceTransaction,
    now: Date = new Date(),
  ): Promise<void> {
    const transaction = tx as Transaction;
    await sequelize.query(
      `SELECT ${FAMILY_LOCK} FROM (SELECT CAST(:familyId AS uuid) AS family_id) AS f`,
      { replacements: { familyId }, type: QueryTypes.SELECT, transaction },
    );
    await models.RefreshToken.update(
      { revokedAt: now },
      {
        where: {
          familyId,
          revokedAt: { [Op.is]: null },
        },
        transaction,
      },
    );
  }

  async revokeAllForUser(
    userId: string,
    now: Date = new Date(),
    tx?: PersistenceTransaction,
  ): Promise<void> {
    await models.RefreshToken.update(
      { revokedAt: now },
      {
        where: {
          userId,
          revokedAt: { [Op.is]: null },
        },
        transaction: tx as Transaction | undefined,
      },
    );
  }
}
