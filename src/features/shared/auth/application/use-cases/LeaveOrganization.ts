import {
  UnauthorizedError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import logger from "@/utils/logger.js";
import type { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import type { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";
import type { OrganizationRepository } from "../../domain/repositories/OrganizationRepository.js";
import type { UserRepository } from "../../domain/repositories/UserRepository.js";
import { endMembership } from "../end-membership.js";
import {
  RotateRefreshToken,
  type RotateRefreshTokenResult,
} from "./RotateRefreshToken.js";

export type LeaveOrganizationInput = {
  userId: string;
  /** The organization the access token is scoped to, which the caller named. */
  organizationId: string;
  /** The password version of the access token: one from before a change may not leave (ADR-0109). */
  passwordVersion: number;
  /** The caller's refresh cookie: the session that goes on elsewhere (ADR-0120). */
  rawRefreshToken: string;
  userAgent?: string | null;
  ip?: string | null;
};

/**
 * Ends the caller's own membership, whatever their role, unless they are the last owner
 * (ADR-0155). Their session goes on in the organization a sign-in would open next. It
 * needs the refresh cookie, as a switch does: an access token alone ends no membership.
 */
export class LeaveOrganization {
  constructor(
    private membershipRepo: MembershipRepository,
    private inviteRepo: OrganizationInviteRepository,
    private userRepo: UserRepository,
    private orgRepo: OrganizationRepository,
    private rotateRefreshToken: RotateRefreshToken,
  ) {}

  async execute(
    input: LeaveOrganizationInput,
  ): Promise<RotateRefreshTokenResult> {
    const user = await this.userRepo.findById(input.userId);
    if (!user) throw new UnauthorizedError("Unauthorized: User not found");
    if (input.passwordVersion !== user.passwordVersion) {
      throw new UnauthorizedError("Unauthorized: Session ended");
    }

    // In the rotation's transaction, so the person leaves and their session moves, or
    // neither. It takes the session's lock first, as ADR-0124 asks.
    const session = await this.rotateRefreshToken.execute({
      rawToken: input.rawRefreshToken,
      expectedUserId: input.userId,
      userAgent: input.userAgent,
      ip: input.ip,
      moveOut: (tx) => this.leave(input, tx),
    });

    logger.info("auth.organization.left", {
      organizationId: input.organizationId,
      userId: input.userId,
    });
    return session;
  }

  /** Returns the organization their session goes to. */
  private async leave(
    { userId, organizationId }: LeaveOrganizationInput,
    tx: PersistenceTransaction,
  ): Promise<string> {
    // Before the membership is read, as every change of an owner does (#389).
    const owners = await this.membershipRepo.findOwnersForUpdate(
      organizationId,
      tx,
    );
    const membership = await this.membershipRepo.findByUserAndOrg(
      userId,
      organizationId,
      tx,
    );
    // An owner removed them since the request came in.
    if (!membership) {
      throw new UnauthorizedError(
        "Unauthorized: Organization membership inactive",
      );
    }
    if (
      membership.isOwner() &&
      !owners.some((owner) => owner.userId !== userId)
    ) {
      throw new ValidationError(
        "The last owner cannot leave the organization: make someone else an owner first",
      );
    }

    const next = await endMembership(
      membership,
      {
        membershipRepo: this.membershipRepo,
        inviteRepo: this.inviteRepo,
        userRepo: this.userRepo,
        orgRepo: this.orgRepo,
      },
      tx,
    );
    if (!next) throw new UnauthorizedError("Unauthorized: User not found");
    return next;
  }
}
