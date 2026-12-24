import {
  ForbiddenError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import { RotateRefreshToken } from "./RotateRefreshToken.js";

export type SwitchOrganizationInput = {
  userId: string;
  organizationId: string;
  /**
   * The password version of the access token making the switch (ADR-0109): a token
   * from before a password change may not switch.
   */
  passwordVersion: number;
  /** The caller's refresh cookie: the session the switch rotates (ADR-0120). */
  rawRefreshToken: string;
  userAgent?: string | null;
  ip?: string | null;
};

export type SwitchOrganizationResult = {
  accessToken: string;
  rawRefreshToken: string;
  refreshExpiresAt: Date;
};

/**
 * Moves the caller's own session into another organization (ADR-0120). The access
 * token alone used to mint a new 30-day session and end every other one (K3 of the
 * dated run of 2026-12-16); a switch now rotates the refresh cookie it is sent,
 * within its family, as a refresh does, and ends no other session.
 */
export class SwitchOrganization {
  constructor(
    private membershipRepo: MembershipRepository,
    private userRepo: UserRepository,
    private rotateRefreshToken: RotateRefreshToken,
  ) {}

  async execute(
    input: SwitchOrganizationInput,
  ): Promise<SwitchOrganizationResult> {
    const membership = await this.membershipRepo.findByUserAndOrg(
      input.userId,
      input.organizationId,
    );
    if (!membership || !membership.isActive()) {
      throw new ForbiddenError(
        "Forbidden: No active membership in this organization",
      );
    }

    const user = await this.userRepo.findById(input.userId);
    if (!user) throw new UnauthorizedError("Unauthorized: User not found");

    // An access token signed before a password change may live out its TTL
    // (ADR-0097), but it may not switch (ADR-0109, #387 review H1). Refused before
    // the rotation, so the session it names is left as it was.
    if (input.passwordVersion !== user.passwordVersion) {
      throw new UnauthorizedError("Unauthorized: Session ended");
    }

    // The rotation locks the cookie's row, refuses one that is not this user's,
    // spent, expired or from an old password, and checks the membership again in
    // its own transaction.
    return this.rotateRefreshToken.execute({
      rawToken: input.rawRefreshToken,
      organizationId: input.organizationId,
      expectedUserId: input.userId,
      userAgent: input.userAgent,
      ip: input.ip,
    });
  }
}
