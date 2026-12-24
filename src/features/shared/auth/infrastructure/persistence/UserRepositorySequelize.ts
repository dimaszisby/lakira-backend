import { Op, Transaction } from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { reloadRow } from "@/shared/infrastructure/persistence/reload-row.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { AuthUser } from "../../domain/entities/AuthUser.js";
import {
  CreateUserDTO,
  UserRepository,
} from "../../domain/repositories/UserRepository.js";
import type { User } from "./models/user.sequelize.js";

const toDomain = (row: User): AuthUser =>
  AuthUser.fromPersistence({
    id: row.id,
    email: row.email,
    username: row.username,
    passwordHash: row.password,
    isPublicProfile: row.isPublicProfile ?? !!row.isPublicProfile,
    emailVerifiedAt: row.emailVerifiedAt ?? null,
    passwordVersion: row.passwordVersion ?? 0,
    createdAt: row.createdAt ?? new Date(0),
    updatedAt: row.updatedAt ?? new Date(0),
    deletedAt: row.deletedAt ?? null,
  });

export class UserRepositorySequelize implements UserRepository {
  async existsByEmail(
    email: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean> {
    const count = await models.User.count({
      where: { email },
      transaction: tx as Transaction | undefined,
    });
    return count > 0;
  }

  async existsByUsername(username: string): Promise<boolean> {
    const count = await models.User.count({ where: { username } });
    return count > 0;
  }

  async findById(
    id: string,
    tx?: PersistenceTransaction,
  ): Promise<AuthUser | null> {
    const user = await models.User.findByPk(id, {
      transaction: tx as Transaction | undefined,
    });
    return user ? toDomain(user) : null;
  }

  async findByIdForUpdate(
    id: string,
    tx: PersistenceTransaction,
  ): Promise<AuthUser | null> {
    const user = await models.User.findByPk(id, {
      // Enough to hold off every write of the row; an insert that references the user,
      // which takes a key share, need not wait for it.
      lock: Transaction.LOCK.NO_KEY_UPDATE,
      transaction: tx as Transaction,
    });
    return user ? toDomain(user) : null;
  }

  async findByIds(ids: string[]): Promise<AuthUser[]> {
    if (ids.length === 0) return [];
    const rows = await models.User.findAll({
      where: { id: { [Op.in]: ids } },
    });
    return rows.map(toDomain);
  }

  async findByEmail(email: string): Promise<AuthUser | null> {
    const user = await models.User.findOne({ where: { email } });
    return user ? toDomain(user) : null;
  }

  async create(
    data: CreateUserDTO,
    tx?: PersistenceTransaction,
  ): Promise<AuthUser> {
    const transaction = tx as Transaction | undefined;
    const created = await models.User.create(
      {
        email: data.email,
        username: data.username,
        password: data.passwordHash,
        isPublicProfile: data.isPublicProfile,
      },
      { transaction },
    );
    await created.reload({ transaction });
    return toDomain(created);
  }

  async save(user: AuthUser, tx?: PersistenceTransaction): Promise<AuthUser> {
    const transaction = tx as Transaction | undefined;
    // The write, the version bump and the reload must see one another and no one
    // else's: outside a transaction, the reload could return a bump another
    // request committed in between, and a session stamped with it would survive
    // that change (ADR-0109, #387 review L1).
    if (user.changedFields.has("passwordHash") && !transaction) {
      throw new Error("A password is saved only inside a transaction.");
    }
    const row = await models.User.findByPk(user.id, { transaction });
    if (!row) throw new NotFoundError("User not found");
    // Only what the use case changed: a field it merely read may have been
    // changed since by another request, and writing it would undo that
    // (credential-changes D-11).
    const changes: Partial<
      Pick<
        User,
        | "email"
        | "username"
        | "password"
        | "isPublicProfile"
        | "emailVerifiedAt"
      >
    > = {};
    for (const field of user.changedFields) {
      if (field === "email") changes.email = user.email;
      if (field === "username") changes.username = user.username;
      if (field === "passwordHash") changes.password = user.passwordHash;
      if (field === "isPublicProfile")
        changes.isPublicProfile = user.isPublicProfile;
      if (field === "emailVerifiedAt")
        changes.emailVerifiedAt = user.emailVerifiedAt;
    }
    if (Object.keys(changes).length > 0) {
      await row.update(changes, { transaction });
    }
    // A new password bumps the version in SQL, not from the value this request read:
    // a change and a reset that both read v would otherwise both write v+1, and the
    // reset's session would survive the change (ADR-0109).
    if (user.changedFields.has("passwordHash")) {
      await models.User.increment("passwordVersion", {
        by: 1,
        where: { id: user.id },
        transaction,
      });
    }
    await reloadRow(row, "User not found", transaction);
    return toDomain(row);
  }
}
