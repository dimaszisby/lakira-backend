import AppError from "@/utils/AppError.js";
import logger from "@/utils/logger.js";
import {
  EmailMessage,
  EmailSender,
} from "../../application/ports/EmailSender.js";

/**
 * How long a send may take. A job sends after its transaction commits, holding no
 * connection (ADR-0105, ADR-0108), and its worker slot is freed at that commit, so a slow
 * send holds back no other queue's jobs (ADR-0119). It bounds how long the later jobs of
 * its own queue wait once RABBITMQ_PREFETCH sends are open, and how long a worker's drain
 * waits on a send at shutdown.
 */
export const EMAIL_SEND_TIMEOUT_MS = 10_000;

/**
 * How long a job's record may stay pending before its sender is taken for dead and the
 * job runs again (ADR-0108): the send's own bound, plus a margin for the commit before it
 * and the completion after it. It must stay above EMAIL_SEND_TIMEOUT_MS, or a send still
 * inside its bound is run a second time.
 */
export const EMAIL_JOB_STALE_AFTER_MS = EMAIL_SEND_TIMEOUT_MS + 30_000;

/**
 * Bounds whichever sender `EMAIL_PROVIDER` selects. A send still running at
 * the bound is abandoned and the job fails into retry; if the provider then
 * delivers it anyway, the retry sends it again, at least once, as after a crash.
 */
export class TimeoutEmailSender implements EmailSender {
  constructor(
    private readonly inner: EmailSender,
    private readonly timeoutMs: number = EMAIL_SEND_TIMEOUT_MS,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // No recipient: an email address is PII (ADR-0049).
        logger.error("[EMAIL] send did not finish in time", {
          subject: message.subject,
          timeoutMs: this.timeoutMs,
        });
        reject(
          new AppError(
            `Email send did not finish within ${this.timeoutMs} ms`,
            500,
          ),
        );
      }, this.timeoutMs);
    });
    try {
      await Promise.race([this.inner.send(message), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }
}
