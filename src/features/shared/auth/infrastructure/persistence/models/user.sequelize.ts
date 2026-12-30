import { Model, DataTypes, Sequelize, Optional } from "sequelize";
import { UserAttributesBase } from "@/types/db/user.types.js";
import type { DbModels } from "@/infrastructure/db/types.js";
import {
  initPasswordResetToken,
  associatePasswordResetToken,
  PasswordResetToken,
} from "./password-reset-token.sequelize.js";
import {
  initRefreshToken,
  associateRefreshToken,
  RefreshToken,
} from "./refresh-token.sequelize.js";
import {
  initEmailVerificationToken,
  associateEmailVerificationToken,
  EmailVerificationToken,
} from "./email-verification-token.sequelize.js";
import {
  initEmailChangeToken,
  associateEmailChangeToken,
  EmailChangeToken,
} from "./email-change-token.sequelize.js";
import {
  initOrganization,
  associateOrganization,
  Organization,
} from "./organization.sequelize.js";
import {
  initMembership,
  associateMembership,
  Membership,
} from "./membership.sequelize.js";
import {
  initOrganizationInvite,
  associateOrganizationInvite,
  OrganizationInvite,
} from "./organization-invite.sequelize.js";

/** A whole bcrypt hash: the version, the cost, then 53 characters of salt and digest. */
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

/**
 * Hashing is `PasswordHasher`'s alone (#437 J48). The model once hashed what reached it
 * unhashed, at a cost of its own, which hid the mistake; it refuses it now, without quoting it.
 */
const requireHash = (user: UserInstance): void => {
  if (!BCRYPT_HASH.test(user.password)) {
    throw new Error(
      "The users table stores a password hash: hash it with PasswordHasher first.",
    );
  }
};

export interface UserAttributes extends UserAttributesBase {
  id?: string;
  /** Bumped by every password write; a session from an older one cannot refresh (ADR-0109). */
  passwordVersion?: number;
  createdAt?: Date | null;
  updatedAt?: Date | null;
  deletedAt?: Date | null;
}

export type UserCreationAttributes = Optional<UserAttributes, "id">;

export interface UserInstance extends Model<UserAttributes>, UserAttributes {}

export class User
  extends Model<UserAttributes, UserCreationAttributes>
  implements UserAttributes
{
  declare id: string;
  declare username: string;
  declare email: string;
  declare password: string;
  declare isPublicProfile: boolean;
  declare emailVerifiedAt?: Date | null;
  declare passwordVersion?: number;

  declare createdAt?: Date | null;
  declare updatedAt?: Date | null;
  declare deletedAt?: Date | null;

  static initModel(sequelize: Sequelize) {
    User.init(
      {
        id: {
          type: DataTypes.UUID,
          defaultValue: DataTypes.UUIDV4,
          primaryKey: true,
        },
        username: {
          type: DataTypes.STRING,
          unique: true,
          allowNull: false,
        },
        email: {
          type: DataTypes.STRING,
          unique: true,
          allowNull: false,
          validate: { isEmail: true },
        },
        password: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        isPublicProfile: {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: true,
        },
        emailVerifiedAt: {
          type: DataTypes.DATE,
          allowNull: true,
        },
        passwordVersion: {
          type: DataTypes.INTEGER,
          allowNull: false,
          defaultValue: 0,
        },
        deletedAt: {
          type: DataTypes.DATE,
          allowNull: true,
        },
      },
      {
        sequelize,
        modelName: "User",
        tableName: "users",
        paranoid: true,
        underscored: true,
        schema: "public",
        hooks: {
          beforeCreate: requireHash,
          beforeUpdate: (user: UserInstance) => {
            if (user.changed("password")) requireHash(user);
          },
        },
      },
    );

    return User;
  }

  static associate(models: DbModels) {
    // example-domain:start
    User.hasMany(models.Metric, {
      as: "metrics",
      foreignKey: { name: "userId", field: "user_id", allowNull: false },
      onDelete: "CASCADE",
    });

    User.hasMany(models.MetricCategory, {
      as: "categories",
      foreignKey: { name: "userId", field: "user_id", allowNull: false },
      onDelete: "CASCADE",
    });

    // example-domain:end
    User.hasMany(models.PasswordResetToken, {
      as: "passwordResetTokens",
      foreignKey: { name: "userId", field: "user_id", allowNull: false },
      onDelete: "CASCADE",
    });

    User.hasMany(models.RefreshToken, {
      as: "refreshTokens",
      foreignKey: { name: "userId", field: "user_id", allowNull: false },
      onDelete: "CASCADE",
    });

    User.hasMany(models.EmailVerificationToken, {
      as: "emailVerificationTokens",
      foreignKey: { name: "userId", field: "user_id", allowNull: false },
      onDelete: "CASCADE",
    });

    User.hasMany(models.EmailChangeToken, {
      as: "emailChangeTokens",
      foreignKey: { name: "userId", field: "user_id", allowNull: false },
      onDelete: "CASCADE",
    });

    User.hasMany(models.Membership, {
      as: "memberships",
      foreignKey: { name: "userId", field: "user_id", allowNull: false },
      onDelete: "CASCADE",
    });
  }
}

export function initUser(sequelize: Sequelize) {
  return User.initModel(sequelize);
}
export function associateUser(models: DbModels) {
  User.associate(models);
}

export const registerAuthModels = (sequelize: Sequelize) => {
  initUser(sequelize);
  initPasswordResetToken(sequelize);
  initRefreshToken(sequelize);
  initEmailVerificationToken(sequelize);
  initEmailChangeToken(sequelize);
  initOrganization(sequelize);
  initMembership(sequelize);
  initOrganizationInvite(sequelize);
  return {
    User,
    PasswordResetToken,
    RefreshToken,
    EmailVerificationToken,
    EmailChangeToken,
    Organization,
    Membership,
    OrganizationInvite,
  };
};

export const associateAuthModels = (models: DbModels) => {
  associateUser(models);
  associatePasswordResetToken(models);
  associateRefreshToken(models);
  associateEmailVerificationToken(models);
  associateEmailChangeToken(models);
  associateOrganization(models);
  associateMembership(models);
  associateOrganizationInvite(models);
};
