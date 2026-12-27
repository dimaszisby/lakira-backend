import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";
import type { OrganizationRepository } from "../../domain/repositories/OrganizationRepository.js";
import type { UserRepository } from "../../domain/repositories/UserRepository.js";
import { createOwnOrganization } from "../create-own-organization.js";

export type RemoveMembershipInput = {
  membershipId: string;
  organizationId: string;
  actorRole: string;
  actorUserId: string;
};

const ONLY_OWNERS = "Forbidden: only owner can remove members";

export class RemoveMembership {
  constructor(
    private membershipRepo: MembershipRepository,
    private inviteRepo: OrganizationInviteRepository,
    private userRepo: UserRepository,
    private orgRepo: OrganizationRepository,
    private tx: TransactionPort,
  ) {}

  async execute(input: RemoveMembershipInput): Promise<void> {
    if (input.actorRole !== "owner") {
      throw new ForbiddenError(ONLY_OWNERS);
    }

    await this.tx.runInTransaction(async (tx) => {
      // Before the membership is read, so what is read is not about to change (#389).
      const owners = await this.membershipRepo.findOwnersForUpdate(
        input.organizationId,
        tx,
      );
      // Another owner may have demoted or removed them since the request came in (ADR-0154).
      if (!owners.some((owner) => owner.userId === input.actorUserId)) {
        throw new ForbiddenError(ONLY_OWNERS);
      }

      const membership = await this.membershipRepo.findById(
        input.membershipId,
        tx,
      );
      if (!membership) {
        throw new NotFoundError("Membership not found");
      }

      if (membership.organizationId !== input.organizationId) {
        throw new NotFoundError("Membership not found");
      }

      // It also keeps an owner: the caller is one, and stays.
      if (membership.userId === input.actorUserId) {
        throw new ValidationError(
          "Cannot remove yourself from the organization",
        );
      }

      // The invites this person sent, and the one that waits for their own address, end
      // with the membership (ADR-0144). Before it is deleted: an accept takes the invite
      // first too, so the two cannot deadlock.
      await this.inviteRepo.deletePendingSentBy(
        membership.userId,
        membership.organizationId,
        tx,
      );
      // Their row is held, so two organizations that remove them at once go one after the
      // other, and the second sees that nothing is left (ADR-0154).
      const user = await this.userRepo.findByIdForUpdate(membership.userId, tx);
      if (user) {
        await this.inviteRepo.deletePendingByEmailAndOrg(
          user.email,
          membership.organizationId,
          tx,
        );
      }

      await this.membershipRepo.delete(membership.id, tx);

      // Nobody can sign in without an organization, and no route makes one.
      if (user && !(await this.membershipRepo.findDefaultByUser(user.id, tx))) {
        await createOwnOrganization(
          user,
          { orgRepo: this.orgRepo, membershipRepo: this.membershipRepo },
          tx,
        );
      }
    });
  }
}
