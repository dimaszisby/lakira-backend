import {
  ConflictError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { OrganizationRepository } from "../../domain/repositories/OrganizationRepository.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import { PasswordHasher } from "../ports/PasswordHasher.js";
import { TokenProvider } from "../ports/TokenProvider.js";
import { accessTokenPayload } from "../access-token-payload.js";
import { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { IssueRefreshToken } from "./IssueRefreshToken.js";
import { AuthUser } from "../../domain/entities/AuthUser.js";

export type RegisterInput = {
  email: string;
  password: string;
  passwordConfirmation: string;
  username: string;
  isPublicProfile?: boolean;
  userAgent?: string | null;
  ip?: string | null;
};

export type AuthResult = {
  user: AuthUser;
  token: string;
  rawRefreshToken: string;
  refreshExpiresAt: Date;
};

export class RegisterUser {
  constructor(
    private repo: UserRepository,
    private orgRepo: OrganizationRepository,
    private membershipRepo: MembershipRepository,
    private hasher: PasswordHasher,
    private tokenProvider: TokenProvider,
    private issueRefreshToken: IssueRefreshToken,
    private tx: TransactionPort,
  ) {}

  async execute(input: RegisterInput): Promise<AuthResult> {
    if (input.password !== input.passwordConfirmation) {
      throw new ValidationError("Passwords do not match");
    }

    const email = input.email.trim().toLowerCase();
    const username = input.username.trim();

    if (await this.repo.existsByEmail(email)) {
      throw new ConflictError("Email already in use");
    }
    if (await this.repo.existsByUsername(username)) {
      throw new ConflictError("Username already in use");
    }

    const passwordHash = await this.hasher.hash(input.password);
    const isPublicProfile = input.isPublicProfile ?? true;

    // A registration is one unit of work: the user, their organization, the
    // owning membership, and the refresh token that starts their session. A
    // partial registration leaves an account nobody can sign into.
    const { user, org, sessionId, rawRefreshToken, refreshExpiresAt } =
      await this.tx.runInTransaction(async (tx) => {
        const user = await this.repo.create(
          { email, username, passwordHash, isPublicProfile },
          tx,
        );

        const slugPrefix = username
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 91);
        const slug = slugPrefix + "-" + user.id.slice(0, 8);
        const org = await this.orgRepo.create({ name: username, slug }, tx);

        await this.membershipRepo.create(
          {
            userId: user.id,
            organizationId: org.id,
            role: "owner",
            status: "active",
          },
          tx,
        );

        const { rawToken, refreshToken } =
          await this.issueRefreshToken.executeInTransaction(
            {
              userId: user.id,
              passwordVersion: user.passwordVersion,
              organizationId: org.id,
              userAgent: input.userAgent ?? null,
              ip: input.ip ?? null,
            },
            tx,
          );

        return {
          user,
          org,
          sessionId: refreshToken.familyId,
          rawRefreshToken: rawToken,
          refreshExpiresAt: refreshToken.expiresAt,
        };
      });

    const token = this.tokenProvider.sign(
      accessTokenPayload(user, org.id, sessionId),
    );

    return { user, token, rawRefreshToken, refreshExpiresAt };
  }
}
