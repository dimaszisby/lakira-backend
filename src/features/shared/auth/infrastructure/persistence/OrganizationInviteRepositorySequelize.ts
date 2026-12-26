import { ConflictError } from "@/shared/domain/errors/DomainError.js";
import {
  Op,
  Transaction,
  UniqueConstraintError,
  col,
  fn,
  where,
} from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { OrganizationInvite } from "../../domain/entities/OrganizationInvite.js";
import {
  CreateOrganizationInviteDTO,
  OrganizationInviteRepository,
} from "../../domain/repositories/OrganizationInviteRepository.js";
import { PENDING_INVITE_EXISTS_MESSAGE } from "../../application/use-cases/InviteUserToOrganization.js";
import { toDomainOrganizationInvite } from "../mappers/OrganizationInviteMapper.js";

// Migration 20261018000001: one unaccepted invite per organization and email.
const PENDING_EMAIL_INDEX = "uq_organization_invites_pending_email";

const isPendingEmailConflict = (err: unknown): boolean =>
  err instanceof UniqueConstraintError &&
  (err.parent as { constraint?: string } | undefined)?.constraint ===
    PENDING_EMAIL_INDEX;

export class OrganizationInviteRepositorySequelize implements OrganizationInviteRepository {
  async save(
    data: CreateOrganizationInviteDTO,
    tx?: PersistenceTransaction,
  ): Promise<OrganizationInvite> {
    const transaction = tx as Transaction | undefined;
    try {
      const created = await models.OrganizationInvite.create(
        {
          organizationId: data.organizationId,
          email: data.email,
          role: data.role,
          tokenHash: data.tokenHash,
          expiresAt: data.expiresAt,
          invitedByUserId: data.invitedByUserId,
          inviterPasswordVersion: data.inviterPasswordVersion,
        },
        { transaction },
      );
      await created.reload({ transaction });
      return toDomainOrganizationInvite(created);
    } catch (err) {
      // A concurrent invite passed the same pending check first.
      if (isPendingEmailConflict(err)) {
        throw new ConflictError(PENDING_INVITE_EXISTS_MESSAGE);
      }
      throw err;
    }
  }

  async findById(
    id: string,
    tx?: PersistenceTransaction,
  ): Promise<OrganizationInvite | null> {
    const row = await models.OrganizationInvite.findByPk(id, {
      transaction: tx as Transaction | undefined,
    });
    return row ? toDomainOrganizationInvite(row) : null;
  }

  async findByTokenHash(hash: string): Promise<OrganizationInvite | null> {
    const row = await models.OrganizationInvite.findOne({
      where: { tokenHash: hash },
    });
    return row ? toDomainOrganizationInvite(row) : null;
  }

  async deletePendingByEmailAndOrg(
    email: string,
    organizationId: string,
    tx?: PersistenceTransaction,
  ): Promise<void> {
    // Matched as the index matches, so a row stored in another case goes too.
    await models.OrganizationInvite.destroy({
      where: {
        [Op.and]: [
          where(fn("lower", col("email")), fn("lower", email)),
          { organizationId },
          { acceptedAt: { [Op.is]: null } },
        ],
      },
      transaction: tx as Transaction | undefined,
    });
  }

  async deletePendingSentBy(
    userId: string,
    organizationId: string,
    tx: PersistenceTransaction,
  ): Promise<void> {
    await models.OrganizationInvite.destroy({
      where: {
        invitedByUserId: userId,
        organizationId,
        acceptedAt: { [Op.is]: null },
      },
      transaction: tx as Transaction,
    });
  }

  async replaceTokenHash(
    id: string,
    tokenHash: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean> {
    const [affected] = await models.OrganizationInvite.update(
      { tokenHash },
      {
        where: { id, acceptedAt: { [Op.is]: null } },
        transaction: tx as Transaction | undefined,
      },
    );
    return affected === 1;
  }

  async spend(
    id: string,
    tokenHash: string,
    now: Date,
    tx?: PersistenceTransaction,
  ): Promise<boolean> {
    // Takes the row's lock, as a re-invite's delete does: whichever is second
    // finds the row gone, or no longer pending, and changes nothing.
    const [affected] = await models.OrganizationInvite.update(
      { acceptedAt: now },
      {
        where: {
          id,
          tokenHash,
          acceptedAt: { [Op.is]: null },
          expiresAt: { [Op.gt]: now },
        },
        transaction: tx as Transaction | undefined,
      },
    );
    return affected === 1;
  }
}
