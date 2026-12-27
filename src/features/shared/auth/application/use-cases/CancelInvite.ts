import {
  ForbiddenError,
  NotFoundError,
} from "@/shared/domain/errors/DomainError.js";
import { canInvite } from "../../domain/entities/Membership.js";
import type { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";

export type CancelInviteInput = {
  inviteId: string;
  organizationId: string;
  actorRole: string;
};

/**
 * Takes a waiting invite back, whoever sent it (ADR-0152): anyone who may invite could
 * already replace it, by inviting the address again (ADR-0093). Its link then answers as
 * an unknown one, and a job that has not sent its email yet sends nothing.
 */
export class CancelInvite {
  constructor(private inviteRepo: OrganizationInviteRepository) {}

  async execute(input: CancelInviteInput): Promise<void> {
    if (!canInvite(input.actorRole)) {
      throw new ForbiddenError(
        "Forbidden: only owner or admin can cancel invites",
      );
    }

    // One answer for an unknown invite, another organization's and an accepted one.
    if (!(await this.inviteRepo.cancel(input.inviteId, input.organizationId))) {
      throw new NotFoundError("Invitation not found");
    }
  }
}
