import { OrganizationInvite } from "../../domain/entities/OrganizationInvite.js";
import type { OrganizationInvite as InviteModel } from "../persistence/models/organization-invite.sequelize.js";

export const toDomainOrganizationInvite = (
  row: InviteModel,
): OrganizationInvite =>
  OrganizationInvite.fromPersistence({
    id: row.id,
    organizationId: row.organizationId,
    email: row.email,
    role: row.role,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt,
    acceptedAt: row.acceptedAt,
    invitedByUserId: row.invitedByUserId,
    inviterPasswordVersion: row.inviterPasswordVersion,
    createdAt: row.createdAt ?? new Date(0),
  });
