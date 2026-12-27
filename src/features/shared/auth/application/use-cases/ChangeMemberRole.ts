import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";
import {
  canInvite,
  type MembershipRole,
} from "../../domain/entities/Membership.js";

export type ChangeMemberRoleInput = {
  membershipId: string;
  organizationId: string;
  newRole: MembershipRole;
  actorRole: string;
  actorUserId: string;
};

const ONLY_OWNERS = "Forbidden: only owner can change member roles";

export class ChangeMemberRole {
  constructor(
    private membershipRepo: MembershipRepository,
    private inviteRepo: OrganizationInviteRepository,
    private tx: TransactionPort,
  ) {}

  async execute(input: ChangeMemberRoleInput): Promise<void> {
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

      if (membership.role === input.newRole) {
        return;
      }

      if (membership.isOwner() && owners.length <= 1) {
        throw new ValidationError(
          "Cannot demote the last owner of the organization",
        );
      }

      // A role that may not invite ends the invites its holder sent (ADR-0144), before the
      // membership is written, as a removal does.
      if (!canInvite(input.newRole)) {
        await this.inviteRepo.deletePendingSentBy(
          membership.userId,
          membership.organizationId,
          tx,
        );
      }

      membership.changeRole(input.newRole);
      await this.membershipRepo.save(membership, tx);
    });
  }
}
