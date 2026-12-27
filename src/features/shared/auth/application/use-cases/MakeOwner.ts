import {
  ForbiddenError,
  NotFoundError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import logger from "@/utils/logger.js";
import type { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import type { UserRepository } from "../../domain/repositories/UserRepository.js";
import { ConfirmCurrentPassword } from "./ConfirmCurrentPassword.js";
import { ScheduleAccountNotice } from "./ScheduleAccountNotice.js";

export type MakeOwnerInput = {
  membershipId: string;
  organizationId: string;
  actorRole: string;
  actorUserId: string;
  /** The session the access token names, whose wrong passwords are counted (ADR-0148). */
  callerSessionId: string | null;
  currentPassword: string;
};

const ONLY_OWNERS = "Forbidden: only owner can make another owner";

/**
 * Makes a member an owner beside the ones there are, once the caller gives their current
 * password: a new owner may remove every other (ADR-0154). To hand an organization over,
 * its owner then changes their own role.
 */
export class MakeOwner {
  constructor(
    private membershipRepo: MembershipRepository,
    private userRepo: UserRepository,
    private confirmCurrentPassword: ConfirmCurrentPassword,
    private scheduleAccountNotice: ScheduleAccountNotice,
    private tx: TransactionPort,
  ) {}

  async execute(input: MakeOwnerInput): Promise<void> {
    if (input.actorRole !== "owner") throw new ForbiddenError(ONLY_OWNERS);

    const caller = await this.userRepo.findById(input.actorUserId);
    if (!caller) throw new NotFoundError("User not found");
    await this.confirmCurrentPassword.execute({
      user: caller,
      sessionId: input.callerSessionId,
      currentPassword: input.currentPassword,
    });

    const added = await this.promote(input);
    if (!added) return;

    logger.info("auth.organization.owner_added", {
      organizationId: input.organizationId,
      userId: added.userId,
      byUserId: input.actorUserId,
    });
    // After the commit, and none of them can fail the request.
    await this.scheduleAccountNotice.execute({
      userId: added.userId,
      notice: "made_owner",
    });
    for (const userId of added.otherOwnerIds) {
      await this.scheduleAccountNotice.execute({
        userId,
        notice: "owner_added",
      });
    }
  }

  /** Null when they are an owner already. */
  private promote(
    input: MakeOwnerInput,
  ): Promise<{ userId: string; otherOwnerIds: string[] } | null> {
    return this.tx.runInTransaction(async (tx) => {
      // First, as every change of an owner does (#389).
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
      if (
        !membership ||
        membership.organizationId !== input.organizationId ||
        !membership.isActive()
      ) {
        throw new NotFoundError("Membership not found");
      }
      if (membership.isOwner()) return null;

      membership.changeRole("owner");
      await this.membershipRepo.save(membership, tx);
      return {
        userId: membership.userId,
        otherOwnerIds: owners.map((owner) => owner.userId),
      };
    });
  }
}
