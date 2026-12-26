import { Op, Transaction } from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import type { Organization } from "../../domain/entities/Organization.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import {
  CreateOrganizationDTO,
  OrganizationRepository,
} from "../../domain/repositories/OrganizationRepository.js";
import { toDomainOrganization } from "../mappers/OrganizationMapper.js";

export class OrganizationRepositorySequelize implements OrganizationRepository {
  async findById(
    id: string,
    tx?: PersistenceTransaction,
  ): Promise<Organization | null> {
    const row = await models.Organization.findByPk(id, {
      transaction: tx as Transaction | undefined,
    });
    return row ? toDomainOrganization(row) : null;
  }

  async findByIds(ids: string[]): Promise<Organization[]> {
    if (ids.length === 0) return [];
    const rows = await models.Organization.findAll({
      where: { id: { [Op.in]: ids } },
    });
    return rows.map(toDomainOrganization);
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
    return toDomainOrganization(created);
  }
}
