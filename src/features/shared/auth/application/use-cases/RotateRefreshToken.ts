import { UnauthorizedError } from "@/shared/domain/errors/DomainError.js";
import logger from "@/utils/logger.js";
import { logClient } from "@/utils/client-ip.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { TokenProvider } from "../ports/TokenProvider.js";
import { TokenHasher } from "../ports/TokenHasher.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import { IssueRefreshToken } from "./IssueRefreshToken.js";

export type RotateRefreshTokenInput = {
  rawToken: string;
  userAgent?: string | null;
  ip?: string | null;
  /**
   * An organization switch's target: the new token is issued there, once the user's
   * membership in it is checked. A refresh leaves it unset and keeps the token's own
   * (ADR-0120).
   */
  organizationId?: string;
  /**
   * The user an organization switch's access token names. A token of anyone else's is
   * refused and nothing is revoked: it is no evidence of theft from its family (ADR-0120).
   */
  expectedUserId?: string;
};

export type RotateRefreshTokenResult = {
  accessToken: string;
  rawRefreshToken: string;
};

type RevokeAndReject = {
  kind: "revoke";
  familyId: string;
  /** `reuse`: rotated away, then presented again. `revoked`: a session that ended. */
  reason: "reuse" | "revoked" | "expired" | "stale_password";
  ip?: string | null;
  userId?: string;
};

export class RotateRefreshToken {
  constructor(
    private refreshTokenRepo: RefreshTokenRepository,
    private userRepo: UserRepository,
    private membershipRepo: MembershipRepository,
    private tokenProvider: TokenProvider,
    private tokenHasher: TokenHasher,
    private issueRefreshToken: IssueRefreshToken,
    private tx: TransactionPort,
  ) {}

  async execute(
    input: RotateRefreshTokenInput,
  ): Promise<RotateRefreshTokenResult> {
    const tokenHash = this.tokenHasher.hash(input.rawToken);

    const result = await this.tx.runInTransaction<
      RotateRefreshTokenResult | RevokeAndReject
    >(async (transaction) => {
      const existing = await this.refreshTokenRepo.findByTokenHashForUpdate(
        tokenHash,
        transaction,
      );

      if (!existing) {
        throw new UnauthorizedError("Unauthorized: Invalid refresh token");
      }

      // Before any check that revokes: a switch whose cookie is not its caller's
      // ends no one's session (ADR-0120).
      if (
        input.expectedUserId !== undefined &&
        existing.userId !== input.expectedUserId
      ) {
        throw new UnauthorizedError("Unauthorized: Invalid refresh token");
      }

      if (existing.isRevoked()) {
        // Only a token that was rotated away is evidence of theft. One revoked
        // where it stood, by logout, an organization switch, or a password
        // reset or change, is a session that ended (ADR-0097).
        return {
          kind: "revoke",
          familyId: existing.familyId,
          reason: existing.replacedById === null ? "revoked" : "reuse",
          ip: input.ip,
          userId: existing.userId,
        };
      }

      if (existing.isExpired()) {
        return {
          kind: "revoke",
          familyId: existing.familyId,
          reason: "expired",
        };
      }

      // Read through the refresh's own transaction: one connection per refresh
      // (ADR-0077), and the version compared below is the committed one.
      const user = await this.userRepo.findById(existing.userId, transaction);
      if (!user) {
        throw new UnauthorizedError("Unauthorized: User not found");
      }

      // Issued under a password that has since changed (ADR-0109): a session that a
      // change's revocation could not see, because it was saved after it. It ended
      // with the change, as a revoked one did.
      if (existing.passwordVersion !== user.passwordVersion) {
        return {
          kind: "revoke",
          familyId: existing.familyId,
          reason: "stale_password",
          ip: input.ip,
          userId: existing.userId,
        };
      }

      let organizationId: string;
      // A switch's target first, then the token's own (ADR-0120).
      const named = input.organizationId ?? existing.organizationId;
      if (named) {
        // Through the rotation's own transaction: one connection, and the
        // membership a switch moves into is read where the rotation commits.
        const membership = await this.membershipRepo.findByUserAndOrg(
          existing.userId,
          named,
          transaction,
        );
        if (!membership || !membership.isActive()) {
          throw new UnauthorizedError(
            "Unauthorized: Organization membership inactive",
          );
        }
        organizationId = named;
      } else {
        const membership = await this.membershipRepo.findDefaultByUser(
          existing.userId,
        );
        if (!membership) {
          throw new UnauthorizedError(
            "Unauthorized: No organization membership",
          );
        }
        organizationId = membership.organizationId;
      }

      existing.markRevoked();
      const { rawToken: newRawToken, refreshToken: newRefreshToken } =
        await this.issueRefreshToken.executeInTransaction(
          {
            userId: existing.userId,
            passwordVersion: existing.passwordVersion,
            familyId: existing.familyId,
            organizationId,
            userAgent: input.userAgent,
            ip: input.ip,
          },
          transaction,
        );

      existing.replaceWith(newRefreshToken.id);
      await this.refreshTokenRepo.save(existing, transaction);

      const accessToken = this.tokenProvider.sign({
        id: user.id,
        email: user.email,
        username: user.username,
        organizationId,
        pv: existing.passwordVersion,
      });

      // A switch rotates as a refresh does, and says so (ADR-0120): ids only.
      logger.info("auth.refresh.success", {
        userId: existing.userId,
        familyId: existing.familyId,
        organizationId,
        via: input.organizationId === undefined ? "refresh" : "switch",
      });

      return { accessToken, rawRefreshToken: newRawToken };
    });

    // Only a refusal carries a `kind`; past this block the result is the new pair.
    if ("kind" in result) {
      if (result.reason === "reuse") {
        // The client as the limiters key it, never the raw address or the
        // user agent (#317 Y3, kit D-02); the token row keeps both.
        logger.warn("auth.refresh.reuse_detected", {
          userId: result.userId,
          familyId: result.familyId,
          ...logClient(result.ip),
        });
      } else if (result.reason === "revoked") {
        logger.info("auth.refresh.session_ended", {
          userId: result.userId,
          familyId: result.familyId,
        });
      } else if (result.reason === "stale_password") {
        // A session that outlived a password change: what Z1 looked like, or a
        // token stolen before the change. Ids only (#387 review L2).
        logger.warn("auth.refresh.stale_password_version", {
          userId: result.userId,
          familyId: result.familyId,
        });
      }
      await this.refreshTokenRepo.revokeFamily(result.familyId);
      throw new UnauthorizedError("Unauthorized: Invalid refresh token");
    }

    return result;
  }
}
