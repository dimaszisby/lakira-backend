import AppError from "@/utils/AppError.js";
import logger, { loggableErrorMessage } from "@/utils/logger.js";
import {
  EmailMessage,
  EmailSender,
} from "../../application/ports/EmailSender.js";
import { EMAIL_SEND_TIMEOUT_MS } from "./TimeoutEmailSender.js";

/**
 * Delivers mail to a Mailpit catcher through its HTTP send API, so local and
 * VPS-staging mail can be read in Mailpit's inbox or API instead of a log.
 * Refused when NODE_ENV=production (ADR-0048).
 */
export class MailpitEmailSender implements EmailSender {
  constructor(
    private baseUrl: string,
    private from: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const url = new URL("/api/v1/send", this.baseUrl);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Abandons the request itself, not only the wait for it (ADR-0077).
        signal: AbortSignal.timeout(EMAIL_SEND_TIMEOUT_MS),
        body: JSON.stringify({
          From: { Email: this.from },
          To: [{ Email: message.to }],
          Subject: message.subject,
          HTML: message.html,
          Text: message.text,
        }),
      });
    } catch (error) {
      this.logFailure(message, { error });
      throw new AppError(
        `Mailpit email send failed: ${loggableErrorMessage(error)}`,
        500,
      );
    }

    if (!response.ok) {
      this.logFailure(message, { status: response.status });
      throw new AppError(
        `Mailpit email send failed: HTTP ${response.status}`,
        500,
      );
    }
  }

  // The error itself, or the status Mailpit answered: never a message string,
  // which the logger's masking never sees (ADR-0059, #317 Y4). No recipient:
  // an email address is PII (.claude/rules/security.md).
  private logFailure(
    message: EmailMessage,
    detail: { error: unknown } | { status: number },
  ) {
    logger.error("[EMAIL:MAILPIT] failed to send email", {
      subject: message.subject,
      ...detail,
    });
  }
}
