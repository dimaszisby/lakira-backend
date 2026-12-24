import logger from "@/utils/logger.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { EmailVerificationTokenRepository } from "../../domain/repositories/EmailVerificationTokenRepository.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { EmailSender, type EmailMessage } from "../ports/EmailSender.js";
import type { TokenHasher } from "../ports/TokenHasher.js";

export const VERIFICATION_TOKEN_TTL_SEC = 86400;

export type RequestEmailVerificationInput = {
  userId: string;
};

export type RequestEmailVerificationDeps = {
  frontendVerifyUrl: string;
  buildEmail: (
    link: string,
    ttlHours: number,
  ) => {
    subject: string;
    text: string;
    html: string;
  };
  ttlSec?: number;
  now?: () => Date;
};

export class RequestEmailVerification {
  constructor(
    private userRepo: UserRepository,
    private tokenRepo: EmailVerificationTokenRepository,
    private emailSender: EmailSender,
    private tx: TransactionPort,
    private linkTokens: TokenHasher,
    private deps: RequestEmailVerificationDeps,
  ) {}

  /** In process, after the commit: a failed send is logged, not retried. */
  async execute(input: RequestEmailVerificationInput): Promise<void> {
    const email = await this.tx.runInTransaction((tx) =>
      this.prepareInTransaction(input.userId, tx),
    );
    if (!email) return;

    try {
      await this.emailSender.send(email);
    } catch (error) {
      logger.error("Failed to send verification email", {
        userId: input.userId,
        error,
      });
    }
  }

  /** Sends a message `prepareInTransaction` built. */
  send(message: EmailMessage): Promise<void> {
    return this.emailSender.send(message);
  }

  /**
   * Revokes the user's earlier tokens and mints one, through `tx`, and builds the email
   * they owe, unsent; null when none is owed. Every caller sends it after the commit
   * (ADR-0105). The user's row is locked first, so of two requests at once the second
   * revokes the first one's link (#392 Q64), and the row is taken before the links, as
   * every other path takes them (#415).
   */
  async prepareInTransaction(
    userId: string,
    tx: PersistenceTransaction,
  ): Promise<EmailMessage | null> {
    const user = await this.userRepo.findByIdForUpdate(userId, tx);
    if (!user) return null;

    if (user.emailVerifiedAt !== null) return null;

    const now = this.deps.now ? this.deps.now() : new Date();
    const ttlSec = this.deps.ttlSec ?? VERIFICATION_TOKEN_TTL_SEC;

    await this.tokenRepo.revokeAllForUser(user.id, now, tx);

    const rawToken = this.linkTokens.generate();
    const tokenHash = this.linkTokens.hash(rawToken);
    const expiresAt = new Date(now.getTime() + ttlSec * 1000);

    await this.tokenRepo.save({ userId: user.id, tokenHash, expiresAt }, tx);

    const link = this.buildVerifyLink(rawToken);
    const ttlHours = Math.round(ttlSec / 3600);
    const message = this.deps.buildEmail(link, ttlHours);

    return {
      to: user.email,
      subject: message.subject,
      html: message.html,
      text: message.text,
    };
  }

  private buildVerifyLink(rawToken: string): string {
    const base = this.deps.frontendVerifyUrl;
    const separator = base.includes("?") ? "&" : "?";
    return `${base}${separator}token=${encodeURIComponent(rawToken)}`;
  }
}
