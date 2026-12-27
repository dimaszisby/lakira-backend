/** Slots that bulk jobs leave free, where there are enough (ADR-0153). */
const KEPT_FROM_BULK = 2;

export interface JobKind {
  /** One of many a caller can add at once, such as an import. See ADR-0153. */
  bulk?: boolean;
}

interface Waiter {
  bulk: boolean;
  grant: (release: () => void) => void;
}

/**
 * How many job transactions one worker runs at once, across every consumer it
 * holds (ADR-0100). Each job takes one database connection for its transaction
 * (ADR-0077), so the worker sizes this from `DB_POOL_MAX`: a delivered message
 * waits here, holding nothing, instead of waiting on the pool, where the
 * acquire timeout would fail it into retry (audit 2026-11-14, X62). A job frees
 * its slot once its transaction settles, so an email job's send, which holds no
 * connection, holds no slot either (ADR-0119, audit 2026-12-16, K60).
 *
 * Bulk jobs, of every consumer together, take at most `bulkSize` of the slots, so
 * a burst of them leaves room for the emails (ADR-0153, #242).
 */
export class JobSlots {
  /** The most slots bulk jobs may hold: all but two, and always one. */
  readonly bulkSize: number;
  private inUse = 0;
  private bulkInUse = 0;
  private readonly waiters: Waiter[] = [];

  constructor(readonly size: number) {
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError(
        `JobSlots needs a whole size of 1 or more, got ${size}`,
      );
    }
    this.bulkSize = Math.max(1, size - KEPT_FROM_BULK);
  }

  /** Jobs holding a slot now. */
  get running(): number {
    return this.inUse;
  }

  /** Jobs waiting for one. */
  get waiting(): number {
    return this.waiters.length;
  }

  /** Whether a job of this kind would get a slot now. */
  hasRoom({ bulk = false }: JobKind = {}): boolean {
    return this.inUse < this.size && (!bulk || this.bulkInUse < this.bulkSize);
  }

  /**
   * Resolves with this job's release, in arrival order, except that a bulk job
   * waiting for a bulk place holds back no other job. A waiter whose signal
   * aborts is removed and rejects with the signal's reason, holding no slot.
   */
  acquire(
    signal?: AbortSignal,
    { bulk = false }: JobKind = {},
  ): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.hasRoom({ bulk })) return Promise.resolve(this.take(bulk));

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const index = this.waiters.indexOf(waiter);
        if (index !== -1) this.waiters.splice(index, 1);
        reject(signal?.reason);
      };
      const waiter: Waiter = {
        bulk,
        grant: (release) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(release);
        },
      };
      this.waiters.push(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  /** Counts a job in; its release frees the slot once, however often it is called. */
  private take(bulk: boolean): () => void {
    this.inUse++;
    if (bulk) this.bulkInUse++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inUse--;
      if (bulk) this.bulkInUse--;
      this.grantNext();
    };
  }

  /**
   * Passes a freed slot to the first waiter that may take it, in the same call,
   * so a job arriving meanwhile cannot take it out of turn. One slot was freed,
   * so at most one waiter can start.
   */
  private grantNext(): void {
    const index = this.waiters.findIndex((waiter) => this.hasRoom(waiter));
    if (index === -1) return;
    const [next] = this.waiters.splice(index, 1);
    next.grant(this.take(next.bulk));
  }
}
