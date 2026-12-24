import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";

export type RemoveMembershipInput = {
  membershipId: string;
  organizationId: string;
  actorRole: string;
  actorUserId: string;
};

export class RemoveMembership {
  constructor(
    private membershipRepo: MembershipRepository,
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

      await this.membershipRepo.delete(membership.id, tx);
    });
  }
}
