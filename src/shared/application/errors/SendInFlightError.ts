/**
 * Another run of this message has committed its record and is still sending (ADR-0108).
 * Not terminal: the consumer retries the message, and a later delivery finds the send
 * settled, as a duplicate to ack or a released record to run again.
 */
export class SendInFlightError extends Error {
  constructor(messageId: unknown, queue: string) {
    super(
      `Message ${String(messageId)} on ${queue} is being sent by another run; retrying later.`,
    );
    this.name = "SendInFlightError";
  }
}
