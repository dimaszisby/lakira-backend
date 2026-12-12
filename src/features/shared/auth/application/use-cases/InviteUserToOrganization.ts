import {
  ForbiddenError,
  NotFoundError,
} from "@/shared/domain/errors/DomainError.js";
import crypto, { randomUUID } from "node:crypto";
import logger from "@/utils/logger.js";
import {
  EXCHANGES,
  QUEUES,
  ROUTING_KEYS,
} from "@/shared/application/messaging/job-routes.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import { runOnceThenSend } from "@/shared/application/messaging/run-once-then-send.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";
import { OrganizationRepository } from "../../domain/repositories/OrganizationRepository.js";
import { EmailSender, type EmailMessage } from "../ports/EmailSender.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type {
  InviteRole,
  OrganizationInvite,
} from "../../domain/entities/OrganizationInvite.js";

/**
 * What the repository answers when the unique index refuses a second invite: since
 * #249 a re-invite replaces a pending one, so only two invites racing see it.
 */
export const PENDING_INVITE_EXISTS_MESSAGE =
  "An invitation is already pending for this email";

export type InviteUserToOrganizationInput = {
  organizationId: string;
  email: string;
  role: InviteRole;
  inviterUserId: string;
  inviterRole: string;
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
    private emailSender: EmailSender,
    private queue: MessageQueuePort,
    private idempotency: MessageIdempotencyPort,
    private tx: TransactionPort,
    private deps: InviteUserToOrganizationDeps,
  ) {}

  /**
   * A pending invite for the address is replaced: deleted in the transaction that
   * saves the new one, so its link stops working and the newer role wins (#249,
   * ADR-0093). Hands the email to the worker when the queue is on (ADR-0070).
   * Otherwise the email is sent holding no connection, then the replacement is saved,
   * so a failed send leaves the earlier invite as it was (ADR-0105, which amends
   * ADR-0070's D-03).
   */
  async execute(input: InviteUserToOrganizationInput): Promise<void> {
    if (input.inviterRole !== "owner" && input.inviterRole !== "admin") {
      throw new ForbiddenError(
        "Forbidden: only owner or admin can invite members",
      );
    }

    const org = await this.orgRepo.findById(input.organizationId);
    if (!org) {
      throw new NotFoundError("Organization not found");
    }

    const email = input.email.trim().toLowerCase();
    const now = this.now();

    const ttlDays = this.ttlDays();
    const { rawToken, tokenHash } = mintToken();
    const data = {
      organizationId: input.organizationId,
      email,
      role: input.role,
      tokenHash,
      expiresAt: new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000),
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

    if (!this.queue.isEnabled()) {
      // Sent first, holding no connection, then saved (ADR-0105). A failed send writes
      // nothing, so a pending invite it would replace keeps working, link and all (#249).
      // If the save then fails (the database, or a racing invite's 409), the link sent
      // never works; the inviter's retry sends one that does.
      await this.emailSender.send(this.message(email, rawToken));
      await this.tx.runInTransaction(replace);
      return;
    }

    // Saved with the hash of a token nobody sees; the sender mints the one it
    // emails (D-02). The replaced invite's job, if it still waits, finds no
    // invite and sends nothing.
    const invite = await this.tx.runInTransaction(replace);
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

    // The publish may still have reached the broker, so the fallback is the job itself, under
    // the id it was published with: whichever of this and the worker runs second sends nothing
    // (queue-failure-paths D-03, ADR-0080; audit 2026-10-20 X68). It sends after the commit
    // (ADR-0105). A failed send keeps the job's record: the invite is deleted below, so a
    // copy on the broker has nothing to send, and a released one could email a link the
    // delete then kills (review L1).
    try {
      const outcome = await runOnceThenSend(
        this.idempotency,
        { messageId, queue: QUEUES.AUTH_SEND_INVITE_EMAIL },
        (tx) => this.prepareInTransaction(invite.id, tx),
        (message) => this.emailSender.send(message),
        { releaseOnFailure: false },
      );
      if (outcome !== "processed") {
        logger.info(
          "[RABBITMQ] Invite email sent, or being sent, by the worker.",
          {
            inviteId: invite.id,
            messageId,
          },
        );
      }
    } catch (error) {
      // Nobody received it, so it must not answer 409 on the retry (D-03).
      await this.inviteRepo.deleteById(invite.id);
      throw error;
    }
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
    const { rawToken, tokenHash } = mintToken();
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
    const link = this.buildInviteLink(rawToken);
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

  private buildInviteLink(rawToken: string): string {
    const base = this.deps.frontendInviteUrl;
    const separator = base.includes("?") ? "&" : "?";
    return `${base}${separator}token=${encodeURIComponent(rawToken)}`;
  }
}

const mintToken = (): { rawToken: string; tokenHash: string } => {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  return { rawToken, tokenHash };
};
