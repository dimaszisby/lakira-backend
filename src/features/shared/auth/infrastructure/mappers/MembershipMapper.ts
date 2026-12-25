import { Membership } from "../../domain/entities/Membership.js";
import type { Membership as MembershipModel } from "../persistence/models/membership.sequelize.js";

export const toDomainMembership = (row: MembershipModel): Membership =>
  Membership.fromPersistence({
    id: row.id,
    userId: row.userId,
    organizationId: row.organizationId,
    role: row.role,
    status: row.status,
    joinedAt: row.joinedAt,
  });
