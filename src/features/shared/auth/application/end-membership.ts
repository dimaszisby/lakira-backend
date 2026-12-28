import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { Membership } from "../domain/entities/Membership.js";
import type { MembershipRepository } from "../domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "../domain/repositories/OrganizationInviteRepository.js";
import type { OrganizationRepository } from "../domain/repositories/OrganizationRepository.js";
import type { UserRepository } from "../domain/repositories/UserRepository.js";
import { createOwnOrganization } from "./create-own-organization.js";

/**
 * Ends a membership and what goes with it, whether an owner removes the person or they
 * leave (ADR-0155). The caller has locked the organization's owners in `tx`, and has
 * checked that one stays. Returns the organization a sign-in would open for them next, or
 * null when their account is gone.
 */
export const endMembership = async (
  membership: Membership,
  repos: {
    membershipRepo: MembershipRepository;
    inviteRepo: OrganizationInviteRepository;
    userRepo: UserRepository;
    orgRepo: OrganizationRepository;
  },
  tx: PersistenceTransaction,
): Promise<string | null> => {
  const { membershipRepo, inviteRepo, userRepo, orgRepo } = repos;

  // The invites this person sent, and the one that waits for their own address, end
  // with the membership (ADR-0144). Before it is deleted: an accept takes the invite
  // first too, so the two cannot deadlock.
  await inviteRepo.deletePendingSentBy(
    membership.userId,
    membership.organizationId,
    tx,
  );
  // Their row is held, so two organizations they go from at once go one after the other,
  // and the second sees that nothing is left (ADR-0154).
  const user = await userRepo.findByIdForUpdate(membership.userId, tx);
  if (user) {
    await inviteRepo.deletePendingByEmailAndOrg(
      user.email,
      membership.organizationId,
      tx,
    );
  }

  await membershipRepo.delete(membership.id, tx);
  if (!user) return null;

  const next = await membershipRepo.findDefaultByUser(user.id, tx);
  if (next) return next.organizationId;
  // Nobody can sign in without an organization, and no route makes one.
  const own = await createOwnOrganization(
    user,
    { orgRepo, membershipRepo },
    tx,
  );
  return own.id;
};
