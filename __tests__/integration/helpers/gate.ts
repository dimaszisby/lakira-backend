import { QueryTypes } from "sequelize";
import sequelize from "@/config/db.js";

const gates = new Set<() => void>();

/** For `afterEach`: a test that failed early must not leave a transaction held. */
export const openEveryGate = (): void => {
  for (const open of gates) open();
  gates.clear();
};

/**
 * A point a test holds one request at while another runs. `pass` is awaited by the
 * held side, `reached` resolves once it is there, and `open` lets it go on.
 */
export const createGate = () => {
  let open!: () => void;
  let arrive!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  gates.add(open);
  const reached = new Promise<void>((resolve) => (arrive = resolve));
  return {
    reached,
    open,
    pass: async (): Promise<void> => {
      arrive();
      await opened;
    },
  };
};

const LOCK_WAIT_TIMEOUT_MS = 5000;

/** Resolves once a statement in this database waits for a lock; throws if none does. */
export const untilALockIsWaitedFor = async (): Promise<void> => {
  const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const [row] = await sequelize.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      { type: QueryTypes.SELECT },
    );
    if (row!.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("No statement waited for a lock.");
};
