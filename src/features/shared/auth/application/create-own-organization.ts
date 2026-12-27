import { randomUUID } from "node:crypto";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { Organization } from "../domain/entities/Organization.js";
import type { MembershipRepository } from "../domain/repositories/MembershipRepository.js";
import type { OrganizationRepository } from "../domain/repositories/OrganizationRepository.js";

/**
 * The organization a person starts with, named after them, and their owning membership in
 * it: at registration, and when they leave or are removed from the last one they had
 * (ADR-0154, ADR-0155).
 */
export const createOwnOrganization = async (
  user: { id: string; username: string },
  repos: {
    orgRepo: OrganizationRepository;
    membershipRepo: MembershipRepository;
  },
  tx: PersistenceTransaction,
): Promise<Organization> => {
  const slugPrefix = user.username
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 91);
  // Not the user's id: their first organization may still hold a slug made from it.
  const slug = `${slugPrefix}-${randomUUID().slice(0, 8)}`;
  const organization = await repos.orgRepo.create(
    { name: user.username, slug },
    tx,
  );
  await repos.membershipRepo.create(
    {
      userId: user.id,
      organizationId: organization.id,
      role: "owner",
      status: "active",
    },
    tx,
  );
  return organization;
};
