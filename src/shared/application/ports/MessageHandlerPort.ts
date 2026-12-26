/**
 * What a queue handler is given. Declared here, not in the broker adapter, so a
 * handler in a feature's application layer does not import the broker's client
 * library (ADR-0058).
 *
 * `IncomingMessage` names only what handlers read. The broker's own message type
 * satisfies it structurally, so the consumer passes its message straight through.
 * A handler that needs another field adds it here first.
 */
export interface IncomingMessage {
  content: Buffer;
  properties: {
    /** Set by the publisher. Untyped on the wire, so handlers validate it. */
    messageId?: unknown;
  };
}

export interface MessageContext {
  /** The queue this consumer reads; handlers need it to record processed messages. */
  queue: string;
  /**
   * Called by the handler once its job's transaction has settled, committed or
   * rolled back, before anything it does holding no connection, such as a send.
   * The consumer frees the job's slot there, so a slow send holds back no other
   * queue's jobs (ADR-0119). Safe to call more than once, and it must not throw;
   * a handler that never calls it keeps its slot until it settles.
   */
  afterTransaction?: () => void;
}

export type MessageHandler = (
  msg: IncomingMessage,
  context: MessageContext,
) => Promise<void>;
