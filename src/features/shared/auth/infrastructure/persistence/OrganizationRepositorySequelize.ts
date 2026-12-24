import { Op, Transaction } from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { reloadRow } from "@/shared/infrastructure/persistence/reload-row.js";
import { Organization } from "../../domain/entities/Organization.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import {
  CreateOrganizationDTO,
  OrganizationRepository,
} from "../../domain/repositories/OrganizationRepository.js";
import type { Organization as OrganizationModel } from "./models/organization.sequelize.js";

const toDomain = (row: OrganizationModel): Organization =>
  Organization.fromPersistence({
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.createdAt ?? new Date(0),
    updatedAt: row.updatedAt ?? new Date(0),
    deletedAt: row.deletedAt ?? null,
  });

export class OrganizationRepositorySequelize implements OrganizationRepository {
  async findById(
    id: string,
    tx?: PersistenceTransaction,
  ): Promise<Organization | null> {
    const row = await models.Organization.findByPk(id, {
      transaction: tx as Transaction | undefined,
    });
    return row ? toDomain(row) : null;
  }

  async findByIds(ids: string[]): Promise<Organization[]> {
    if (ids.length === 0) return [];
    const rows = await models.Organization.findAll({
      where: { id: { [Op.in]: ids } },
    });
    return rows.map(toDomain);
  }

  async findBySlug(slug: string): Promise<Organization | null> {
    const row = await models.Organization.findOne({ where: { slug } });
    return row ? toDomain(row) : null;
  }

  async existsBySlug(slug: string): Promise<boolean> {
    const count = await models.Organization.count({ where: { slug } });
    return count > 0;
  }

  async create(
    data: CreateOrganizationDTO,
    tx?: PersistenceTransaction,
  ): Promise<Organization> {
    const transaction = tx as Transaction | undefined;
    const created = await models.Organization.create(
      {
        name: data.name,
        slug: data.slug,
      },
      { transaction },
    );
    await created.reload({ transaction });
    return toDomain(created);
  }

  async save(organization: Organization): Promise<Organization> {
    const row = await models.Organization.findByPk(organization.id);
    if (!row) throw new NotFoundError("Organization not found");
    await row.update({
      name: organization.name,
      slug: organization.slug,
      deletedAt: organization.deletedAt,
    });
    await reloadRow(row, "Organization not found");
    return toDomain(row);
  }
}
