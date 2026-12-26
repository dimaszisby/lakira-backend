import { AuthUser } from "../../domain/entities/AuthUser.js";
import type { User } from "../persistence/models/user.sequelize.js";

export const toDomainUser = (row: User): AuthUser =>
  AuthUser.fromPersistence({
    id: row.id,
    email: row.email,
    username: row.username,
    passwordHash: row.password,
    isPublicProfile: row.isPublicProfile ?? false,
    emailVerifiedAt: row.emailVerifiedAt ?? null,
    passwordVersion: row.passwordVersion ?? 0,
    createdAt: row.createdAt ?? new Date(0),
    updatedAt: row.updatedAt ?? new Date(0),
    deletedAt: row.deletedAt ?? null,
  });
