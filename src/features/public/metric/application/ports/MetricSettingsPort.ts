import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export interface MetricSettingsPort {
  createDefault(
    metricId: string,
    organizationId: string,
    tx?: PersistenceTransaction,
  ): Promise<void>;
  /** The same for a batch, in one statement: a row at a time doubled its time (#424 K42). */
  createDefaults(
    metricIds: string[],
    organizationId: string,
    tx?: PersistenceTransaction,
  ): Promise<void>;
}
