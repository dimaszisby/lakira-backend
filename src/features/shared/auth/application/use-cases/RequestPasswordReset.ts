import { randomUUID } from "node:crypto";
import logger from "@/utils/logger.js";
import {
  EXCHANGES,
  QUEUES,
  ROUTING_KEYS,
} from "@/shared/application/messaging/job-routes.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import { runUnpublishedSend } from "@/shared/application/messaging/run-once-then-send.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { AuthUser } from "../../domain/entities/AuthUser.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { PasswordResetTokenRepository } from "../../domain/repositories/PasswordResetTokenRepository.js";
import { EmailSender, type EmailMessage } from "../ports/EmailSender.js";
import type { TokenHasher } from "../ports/TokenHasher.js";

export const RESET_TOKEN_TTL_MINUTES = 15;

export type RequestPasswordResetInput = {
  email: string;
};

/** The whole message: who to email. No address, no token (durable-password-reset-email D-01). */
export type PasswordResetEmailJob = { userId: string };

export type RequestPasswordResetDeps = {
  frontendResetUrl: string;
  buildEmail: (
    link: string,
    ttlMinutes: number,
  ) => {
    subject: string;
    text: string;
    html: string;
  };
  ttlMinutes?: number;
  now?: () => Date;
};

export class RequestPasswordReset {
  constructor(
    private userRepo: UserRepository,
    private tokenRepo: PasswordResetTokenRepository,
    private emailSender: EmailSender,
    private queue: MessageQueuePort,
    private idempotency: MessageIdempotencyPort,
    private tx: TransactionPort,
    private linkTokens: TokenHasher,
    private deps: RequestPasswordResetDeps,
  ) {}

  /**
   * Hands the email to the worker when the queue is on (ADR-0069). With the
   * queue off, or when the publish fails, sends it in the request as before
   * (D-04). Never fails and never says whether the account exists.
   */
  async execute(input: RequestPasswordResetInput): Promise<void> {
    const email = input.email.trim().toLowerCase();
    const user = await this.userRepo.findByEmail(email);
    if (!user) return;

    if (this.queue.isEnabled()) {
      const job: PasswordResetEmailJob = { userId: user.id };
      const messageId = randomUUID();
      try {
        await this.queue.publish(EXCHANGES.JOBS, job, {
          routingKey: ROUTING_KEYS.AUTH_SEND_PASSWORD_RESET_EMAIL,
          messageId,
        });
        return;
      } catch (error) {
        logger.warn(
          "[RABBITMQ] Password reset email not queued; sending it in this process.",
          {
            userId: user.id,
            error,
          },
        );
      }
      await this.sendJobInRequest(user.id, messageId);
      return;
    }

    await this.sendInRequest(user.id);
  }

  /** After a failed publish. A failed send is logged and left to the worker (ADR-0105). */
  private async sendJobInRequest(
    userId: string,
    messageId: string,
  ): Promise<void> {
    try {
      await runUnpublishedSend(
        this.idempotency,
        { messageId, queue: QUEUES.AUTH_SEND_PASSWORD_RESET_EMAIL },
        { email: "Password reset email", meta: { userId } },
        (tx) => this.prepareInTransaction(userId, tx),
        (message) => this.emailSender.send(message),
      );
    } catch (error) {
      logger.error("Failed to send password reset email", {
        userId,
        error,
      });
    }
  }

  /** Sends a message `prepareInTransaction` built. */
  send(message: EmailMessage): Promise<void> {
    return this.emailSender.send(message);
  }

  /**
   * The token writes, through `tx`, and the email, unsent; null with no user. The user's
   * row is locked first, so of two requests at once the second voids the first one's link
   * (#392 Q64), and the row is taken before the links, as every other path takes them (#415).
   */
  async prepareInTransaction(
    userId: string,
    tx: PersistenceTransaction,
  ): Promise<EmailMessage | null> {
    const user = await this.userRepo.findByIdForUpdate(userId, tx);
    if (!user) return null;
    return this.issue(user, tx);
  }

  /** In this process, after the commit: a failed send is logged, not retried. */
  private async sendInRequest(userId: string): Promise<void> {
    const message = await this.tx.runInTransaction((tx) =>
      this.prepareInTransaction(userId, tx),
    );
    if (!message) return;
    try {
      await this.emailSender.send(message);
    } catch (error) {
      logger.error("Failed to send password reset email", {
        userId,
        error,
      });
    }
  }

  /** Invalidates the user's earlier tokens and mints one. */
  private async issue(
    user: AuthUser,
    tx: PersistenceTransaction,
  ): Promise<EmailMessage> {
    const now = this.deps.now ? this.deps.now() : new Date();
    const ttlMinutes = this.deps.ttlMinutes ?? RESET_TOKEN_TTL_MINUTES;

    await this.tokenRepo.invalidateAllForUser(user.id, now, tx);

    const rawToken = this.linkTokens.generate();
    const tokenHash = this.linkTokens.hash(rawToken);
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);

    await this.tokenRepo.create({ userId: user.id, tokenHash, expiresAt }, tx);

    const link = this.buildResetLink(rawToken);
    const message = this.deps.buildEmail(link, ttlMinutes);

    return {
      to: user.email,
      subject: message.subject,
      html: message.html,
      text: message.text,
    };
  }

  private buildResetLink(rawToken: string): string {
    const base = this.deps.frontendResetUrl;
    const separator = base.includes("?") ? "&" : "?";
    return `${base}${separator}token=${encodeURIComponent(rawToken)}`;
  }
}
