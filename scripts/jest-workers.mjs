import os from "node:os";

/** Room for one worker: what JEST_WORKER_IDLE_MEMORY_LIMIT lets it hold between files (ADR-0094). */
const MEMORY_PER_WORKER = 1024 ** 3;

const thisMachine = () => ({
  cpus: os.availableParallelism(),
  limit: process.constrainedMemory(),
  available: process.availableMemory(),
  free: os.freemem(),
});

/**
 * How many workers Jest starts: three quarters of the CPUs, or what the memory holds when that
 * is less. Counting CPUs alone, the kernel of a small Docker VM killed workers (#372, #426).
 *
 * In a container with a memory limit, Node counts the file cache as used, so just after an
 * `npm ci` almost nothing looks available: the limit itself is read there, or what the machine
 * has free when that is less. Without one, `available` is right, and on macOS `free` is not,
 * since it leaves out what the system can reclaim.
 *
 * @param {{ cpus: number, limit: number, available: number, free: number }} [machine]
 * @returns {number}
 */
export function jestWorkers({ cpus, limit, available, free } = thisMachine()) {
  const memory = limit > 0 ? Math.min(limit, free) : available;
  return Math.max(
    1,
    Math.min(Math.floor(cpus * 0.75), Math.floor(memory / MEMORY_PER_WORKER)),
  );
}
