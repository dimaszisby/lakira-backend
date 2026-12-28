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
import { endMembership } from "../end-membership.js";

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

      // It also keeps an owner: the caller is one, and stays. Leaving is a route of its
      // own, which moves their session (ADR-0155).
      if (membership.userId === input.actorUserId) {
        throw new ValidationError(
          "Cannot remove yourself from the organization",
        );
      }

      await endMembership(
        membership,
        {
          membershipRepo: this.membershipRepo,
          inviteRepo: this.inviteRepo,
          userRepo: this.userRepo,
          orgRepo: this.orgRepo,
        },
        tx,
      );
    });
  }
}
