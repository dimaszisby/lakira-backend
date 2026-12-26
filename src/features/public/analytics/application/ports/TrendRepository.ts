export type TrendQueryCriteria = {
  metricId: string;
  organizationId: string;
  since: Date;
  /** The newest this many points, and no more (ADR-0143). */
  limit: number;
};

export type TrendPoint = {
  date: Date;
  value: number;
};

export interface TrendRepository {
  /** Oldest first. */
  findTrendPoints(criteria: TrendQueryCriteria): Promise<TrendPoint[]>;
}
