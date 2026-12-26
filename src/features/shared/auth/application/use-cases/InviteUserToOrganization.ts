import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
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
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";
import { OrganizationRepository } from "../../domain/repositories/OrganizationRepository.js";
import type { UserRepository } from "../../domain/repositories/UserRepository.js";
import { canInvite } from "../../domain/entities/Membership.js";
import { EmailSender, type EmailMessage } from "../ports/EmailSender.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type {
  InviteRole,
  OrganizationInvite,
} from "../../domain/entities/OrganizationInvite.js";
import type { TokenHasher } from "../ports/TokenHasher.js";

/**
 * What the repository answers when the unique index refuses a second invite: since
 * #249 a re-invite replaces a pending one, so only two invites racing see it.
 */
export const PENDING_INVITE_EXISTS_MESSAGE =
  "An invitation is already pending for this email";
import { emailLink } from "../email-link.js";

export type InviteUserToOrganizationInput = {
  organizationId: string;
  email: string;
  role: InviteRole;
  inviterUserId: string;
  inviterRole: string;
  /** The version the sender's access token was signed under, never the user's current one. */
  inviterPasswordVersion: number;
};

/** The whole message: which invite to email. No address, no token (durable-invite-email D-01). */
export type InviteEmailJob = { inviteId: string };

export type InviteUserToOrganizationDeps = {
  frontendInviteUrl: string;
  /**
   * Names no organization: its name is the inviter's own text (#311, ADR-0101).
   * The invitee sees which organization in the app, after following the link.
   */
  buildEmail: (
    inviteLink: string,
    expiresInDays: number,
  ) => { subject: string; text: string; html: string };
  ttlDays?: number;
  now?: () => Date;
};

export class InviteUserToOrganization {
  constructor(
    private inviteRepo: OrganizationInviteRepository,
    private orgRepo: OrganizationRepository,
    private userRepo: UserRepository,
    private emailSender: EmailSender,
    private queue: MessageQueuePort,
    private idempotency: MessageIdempotencyPort,
    private tx: TransactionPort,
    private linkTokens: TokenHasher,
    private deps: InviteUserToOrganizationDeps,
  ) {}

  /**
   * A pending invite for the address is replaced: deleted in the transaction that
   * saves the new one, so its link stops working and the newer role wins (#249,
   * ADR-0093). The email goes out only after that commit, so a link that arrives names a
   * saved invite, however late (ADR-0134): from the worker when the queue is on
   * (ADR-0070), otherwise in the request, holding no connection (ADR-0105).
   *
   * The invite records its sender and the password version of their session, which
   * `AcceptInvite` checks: it works only while they could still send it (ADR-0144).
   */
  async execute(input: InviteUserToOrganizationInput): Promise<void> {
    if (!canInvite(input.inviterRole)) {
      throw new ForbiddenError(
        "Forbidden: only owner or admin can invite members",
      );
    }

    // An access token from before a password change lives out its TTL, but an invite
    // it sent could not be accepted: refused here, as a switch refuses one (ADR-0109).
    const inviter = await this.userRepo.findById(input.inviterUserId);
    if (inviter?.passwordVersion !== input.inviterPasswordVersion) {
      throw new UnauthorizedError("Unauthorized: Session ended");
    }

    const org = await this.orgRepo.findById(input.organizationId);
    if (!org) {
      throw new NotFoundError("Organization not found");
    }

    const email = input.email.trim().toLowerCase();
    const now = this.now();

    const ttlDays = this.ttlDays();
    const rawToken = this.linkTokens.generate();
    const tokenHash = this.linkTokens.hash(rawToken);
    const data = {
      organizationId: input.organizationId,
      email,
      role: input.role,
      tokenHash,
      expiresAt: new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000),
      invitedByUserId: input.inviterUserId,
      inviterPasswordVersion: input.inviterPasswordVersion,
    };

    // Every pending invite for the address goes, expired or not: the unique index
    // covers them all (kit pending-invite-uniqueness, D-01), and a live one is
    // replaced (#249).
    const replace = async (tx: PersistenceTransaction) => {
      await this.inviteRepo.deletePendingByEmailAndOrg(
        email,
        input.organizationId,
        tx,
      );
      return this.inviteRepo.save(data, tx);
    };

    const invite = await this.tx.runInTransaction(replace);

    // If a send in the request fails, here or in the fallback below, the request fails and
    // the invite stays: the worker, or a provider slower than the send's bound, may still
    // deliver its link, and the inviter's retry replaces it (ADR-0093, ADR-0134). Deleting
    // it, or saving it only after the send, left that link dead (#376 Z60, #392 Q63).
    if (!this.queue.isEnabled()) {
      await this.emailSender.send(this.message(email, rawToken));
      return;
    }

    // With the queue on, nobody sees the token saved above: the sender mints the one it
    // emails (D-02). The replaced invite's job, if it still waits, finds no invite and
    // sends nothing.
    const job: InviteEmailJob = { inviteId: invite.id };
    const messageId = randomUUID();
    try {
      await this.queue.publish(EXCHANGES.JOBS, job, {
        routingKey: ROUTING_KEYS.AUTH_SEND_INVITE_EMAIL,
        messageId,
      });
      return;
    } catch (error) {
      logger.warn(
        "[RABBITMQ] Invite email not queued; sending it in the request.",
        {
          inviteId: invite.id,
          error,
        },
      );
    }

    await runUnpublishedSend(
      this.idempotency,
      { messageId, queue: QUEUES.AUTH_SEND_INVITE_EMAIL },
      { email: "Invite email", meta: { inviteId: invite.id } },
      (tx) => this.prepareInTransaction(invite.id, tx),
      (message) => this.emailSender.send(message),
    );
  }

  /** Sends a message `prepareInTransaction` built. */
  send(message: EmailMessage): Promise<void> {
    return this.emailSender.send(message);
  }

  /**
   * Replaces the invite's token with one minted here, through `tx`, and builds its email,
   * unsent. Null for an invite that is gone, accepted or expired, or whose organization is
   * deleted. The request's fallback sends it after the commit (ADR-0105).
   */
  async prepareInTransaction(
    inviteId: string,
    tx: PersistenceTransaction,
  ): Promise<EmailMessage | null> {
    const invite = await this.inviteRepo.findById(inviteId, tx);
    if (!invite || invite.isAccepted() || invite.isExpired(this.now())) {
      return null;
    }

    const org = await this.orgRepo.findById(invite.organizationId, tx);
    // A deleted organization's invite sends nothing.
    if (!org) return null;

    return this.tokenFor(invite, tx);
  }

  /**
   * Replaces the invite's token with one minted here, and builds its link's email.
   * Null when no pending invite took the token: a re-invite or a revoke got there
   * first, and its link would name a token stored nowhere (#319 Y66).
   */
  private async tokenFor(
    invite: OrganizationInvite,
    tx: PersistenceTransaction,
  ): Promise<EmailMessage | null> {
    const rawToken = this.linkTokens.generate();
    const tokenHash = this.linkTokens.hash(rawToken);
    const stored = await this.inviteRepo.replaceTokenHash(
      invite.id,
      tokenHash,
      tx,
    );
    if (!stored) {
      logger.info(
        "[INVITE] Invite gone before its link was minted; nothing sent.",
        {
          inviteId: invite.id,
        },
      );
      return null;
    }
    return this.message(invite.email, rawToken);
  }

  private message(to: string, rawToken: string): EmailMessage {
    const link = emailLink(this.deps.frontendInviteUrl, rawToken);
    const message = this.deps.buildEmail(link, this.ttlDays());
    return {
      to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    };
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private ttlDays(): number {
    return this.deps.ttlDays ?? 7;
  }
}
