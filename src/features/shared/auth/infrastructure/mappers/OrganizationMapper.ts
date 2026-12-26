import { Organization } from "../../domain/entities/Organization.js";
import type { Organization as OrganizationModel } from "../persistence/models/organization.sequelize.js";

export const toDomainOrganization = (row: OrganizationModel): Organization =>
  Organization.fromPersistence({
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.createdAt ?? new Date(0),
    updatedAt: row.updatedAt ?? new Date(0),
    deletedAt: row.deletedAt ?? null,
  });
