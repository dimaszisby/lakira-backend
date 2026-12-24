import { Resend } from "resend";
import AppError from "@/utils/AppError.js";
import logger from "@/utils/logger.js";
import {
  EmailMessage,
  EmailSender,
} from "../../application/ports/EmailSender.js";

type ResendClient = Pick<Resend, "emails">;

/**
 * The library's client, without its own printing: outside `NODE_ENV=production` it writes each
 * failure to `console.error` as the provider sent it, past the logger and its masking (#422).
 * `logError` is private to the library, so a unit test runs the real one and fails if an
 * upgrade renames it.
 */
const quietClient = (apiKey: string): ResendClient =>
  Object.defineProperty(new Resend(apiKey), "logError", {
    value: () => undefined,
  });

/** A provider's code is a word such as `validation_error`; anything else could be its text. */
const ERROR_CODE = /^[a-z_]{1,64}$/;

/**
 * What a failure is called: the provider's code and status, never its message, which can
 * repeat what it was sent, the recipient included (ADR-0049). Typed `unknown`, since the
 * library hands on whatever JSON came back.
 */
const describeFailure = (error: { name?: unknown; statusCode?: unknown }) => {
  const { name, statusCode } = error;
  const code =
    typeof name === "string" && ERROR_CODE.test(name) ? name : "unknown_error";
  return typeof statusCode === "number" ? `${code} (HTTP ${statusCode})` : code;
};

export class ResendEmailSender implements EmailSender {
  private client: ResendClient;

  constructor(
    apiKey: string,
    private from: string,
    client?: ResendClient,
  ) {
    this.client = client ?? quietClient(apiKey);
  }

  async send(message: EmailMessage): Promise<void> {
    const { error } = await this.client.emails.send({
      from: this.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });

    if (error) {
      // Resend answers with a plain object, so the logger gets the error this
      // throws: an Error it reduces, never a message string (ADR-0059, #317 Y4).
      // No recipient: an email address is PII (ADR-0049). The request id on
      // every log line ties the failure to its request.
      const failure = new AppError(
        `Resend email send failed: ${describeFailure(error)}`,
        500,
      );
      logger.error("[EMAIL:RESEND] failed to send email", {
        subject: message.subject,
        error: failure,
      });
      throw failure;
    }
  }
}
