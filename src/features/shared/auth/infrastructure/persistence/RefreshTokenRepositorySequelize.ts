import {
  Op,
  QueryTypes,
  Transaction,
  literal,
  type OrderItem,
} from "sequelize";
import sequelize from "@/config/db.js";
import { models } from "@/infrastructure/db/models.js";
import { RefreshToken } from "../../domain/entities/RefreshToken.js";
import type {
  LiveSessionsQuery,
  RefreshTokenRepository,
} from "../../domain/repositories/RefreshTokenRepository.js";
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

  async familiesStartedAt(familyIds: string[]): Promise<Map<string, Date>> {
    if (familyIds.length === 0) return new Map();
    const rows = await sequelize.query<{ familyId: string; startedAt: Date }>(
      `SELECT family_id AS "familyId", MIN(issued_at) AS "startedAt"
         FROM refresh_tokens
        WHERE family_id IN (:familyIds)
        GROUP BY family_id`,
      { replacements: { familyIds }, type: QueryTypes.SELECT },
    );
    return new Map(rows.map((row) => [row.familyId, row.startedAt]));
  }

  // A family holds one unrevoked token at a time: a rotation revokes the last and adds
  // the next in one transaction, under the family's lock (ADR-0124).
  async findLiveByUser(
    userId: string,
    { passwordVersion, now, limit, firstFamilyId }: LiveSessionsQuery,
  ): Promise<RefreshToken[]> {
    const order: OrderItem[] = [
      ["issuedAt", "DESC"],
      ["id", "DESC"],
    ];
    if (firstFamilyId) {
      const isFirst = `family_id = ${sequelize.escape(firstFamilyId)}`;
      order.unshift([literal(isFirst), "DESC"]);
    }
    const rows = await models.RefreshToken.findAll({
      where: {
        userId,
        revokedAt: { [Op.is]: null },
        expiresAt: { [Op.gt]: now },
        passwordVersion,
      },
      order,
      limit,
    });
    return rows.map(toDomainRefreshToken);
  }

  async findOpenFamilyIds(userId: string, now: Date): Promise<string[]> {
    const rows = await models.RefreshToken.findAll({
      attributes: ["familyId"],
      where: {
        userId,
        revokedAt: { [Op.is]: null },
        expiresAt: { [Op.gt]: now },
      },
    });
    return [...new Set(rows.map((row) => row.familyId))];
  }

  async isFamilyOpen(familyId: string, userId: string): Promise<boolean> {
    const row = await models.RefreshToken.findOne({
      attributes: ["id"],
      where: { userId, revokedAt: { [Op.is]: null }, familyId },
    });
    return row !== null;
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
