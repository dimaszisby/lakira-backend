import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";
import type { UserRepository } from "../../domain/repositories/UserRepository.js";

export type RemoveMembershipInput = {
  membershipId: string;
  organizationId: string;
  actorRole: string;
  actorUserId: string;
};

export class RemoveMembership {
  constructor(
    private membershipRepo: MembershipRepository,
    private inviteRepo: OrganizationInviteRepository,
    private userRepo: UserRepository,
    private tx: TransactionPort,
  ) {}

  async execute(input: RemoveMembershipInput): Promise<void> {
    if (input.actorRole !== "owner") {
      throw new ForbiddenError("Forbidden: only owner can remove members");
    }

    await this.tx.runInTransaction(async (tx) => {
      // Before the membership is read, so what is read is not about to change (#389).
      const ownerCount = await this.membershipRepo.countOwnersForUpdate(
        input.organizationId,
        tx,
      );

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

      if (membership.userId === input.actorUserId) {
        throw new ValidationError(
          "Cannot remove yourself from the organization",
        );
      }

      if (membership.isOwner() && ownerCount <= 1) {
        throw new ValidationError(
          "Cannot remove the last owner of the organization",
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
      const user = await this.userRepo.findById(membership.userId, tx);
      if (user) {
        await this.inviteRepo.deletePendingByEmailAndOrg(
          user.email,
          membership.organizationId,
          tx,
        );
      }

      await this.membershipRepo.delete(membership.id, tx);
    });
  }
}
