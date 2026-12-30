import {
  MetricSettings,
  type DisplayOptionsProps,
} from "../entities/MetricSettings.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export type CreateMetricSettingsDTO = {
  metricId: string;
  organizationId: string;
  isActive: boolean;
  goalEnabled: boolean;
  goalType: "cumulative" | "incremental" | null;
  goalValue: number | null;
  timeFrameEnabled: boolean;
  startDate: Date | null;
  deadlineDate: Date | null;
  alertEnabled: boolean;
  alertThresholds: number | null;
  isAchieved: boolean;
  displayOptions: DisplayOptionsProps;
};

export interface MetricSettingsRepository {
  /** `tx`: a caller's transaction, for the row a new metric gets in its own (#320 Y44). */
  create(
    data: CreateMetricSettingsDTO,
    tx?: PersistenceTransaction,
  ): Promise<MetricSettings>;
  /** One statement for a batch of new metrics' rows (#424 K42). */
  createMany(
    data: CreateMetricSettingsDTO[],
    tx?: PersistenceTransaction,
  ): Promise<void>;
  findByMetricId(
    organizationId: string,
    metricId: string,
  ): Promise<MetricSettings | null>;
  findById(
    userId: string,
    organizationId: string,
    settingsId: string,
  ): Promise<MetricSettings | null>;
  /** As `findById`, and no other edit of the row starts until `tx` ends (ADR-0157). */
  findByIdForUpdate(
    userId: string,
    organizationId: string,
    settingsId: string,
    tx: PersistenceTransaction,
  ): Promise<MetricSettings | null>;
  /** Writes every field, so the settings were read by `findByIdForUpdate` in the same `tx`. */
  save(
    organizationId: string,
    settings: MetricSettings,
    tx: PersistenceTransaction,
  ): Promise<MetricSettings>;
  delete(organizationId: string, settings: MetricSettings): Promise<void>;
  listByCursor(
    opts: ListMetricSettingsOptions,
  ): Promise<ListMetricSettingsResult>;
}

export type SortField = "createdAt" | "updatedAt" | "isActive";
export type SortParam = SortField | `-${SortField}`;

export type ListMetricSettingsOptions = {
  userId: string;
  organizationId: string;
  limit: number;
  sort: SortParam;
  filter?: { metricId?: string; isActive?: boolean };
  after?: string;
  includeTotal?: boolean;
};

export type ListMetricSettingsResult = {
  items: MetricSettings[];
  nextCursor?: string;
  sort: SortParam;
  limit: number;
  filter?: { metricId?: string; isActive?: boolean };
  totalCount?: number;
};
