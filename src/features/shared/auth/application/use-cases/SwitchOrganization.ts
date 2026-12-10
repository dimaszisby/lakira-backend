import {
  ForbiddenError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import { TokenProvider } from "../ports/TokenProvider.js";
import { IssueRefreshToken } from "./IssueRefreshToken.js";

export type SwitchOrganizationInput = {
  userId: string;
  organizationId: string;
  /**
   * The password version of the access token making the switch (ADR-0109), never the
   * user's current one: a token from before a password change mints a session that
   * cannot refresh.
   */
  passwordVersion: number;
  userAgent?: string | null;
  ip?: string | null;
};

export type SwitchOrganizationResult = {
  accessToken: string;
  rawRefreshToken: string;
};

export class SwitchOrganization {
  constructor(
    private membershipRepo: MembershipRepository,
    private userRepo: UserRepository,
    private refreshTokenRepo: RefreshTokenRepository,
    private tokenProvider: TokenProvider,
    private issueRefreshToken: IssueRefreshToken,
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
    // (ADR-0097), but it may not renew itself: each switch signs a fresh one, so
    // without this a token from the old password could switch, and end the user's
    // other sessions, forever (ADR-0109, #387 review H1). Refused before anything
    // is revoked.
    if (input.passwordVersion !== user.passwordVersion) {
      throw new UnauthorizedError("Unauthorized: Session ended");
    }

    const activeTokens = await this.refreshTokenRepo.findActiveByUser(
      input.userId,
    );
    const familyIds = [...new Set(activeTokens.map((t) => t.familyId))];
    await Promise.all(
      familyIds.map((id) => this.refreshTokenRepo.revokeFamily(id)),
    );

    const accessToken = this.tokenProvider.sign({
      id: user.id,
      email: user.email,
      username: user.username,
      organizationId: input.organizationId,
      pv: input.passwordVersion,
    });

    const { rawToken } = await this.issueRefreshToken.execute({
      userId: user.id,
      passwordVersion: input.passwordVersion,
      organizationId: input.organizationId,
      userAgent: input.userAgent,
      ip: input.ip,
    });

    return { accessToken, rawRefreshToken: rawToken };
  }
}
