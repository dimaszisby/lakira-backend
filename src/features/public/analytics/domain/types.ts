import { BucketAlias } from "./buckets.js";

export type FillMode = "none" | "zero" | "nan";

// * Base Singular Visualization
export type VizSeries = {
  bucketStartISO: string;
  value: number | null;
};

export type VizStats = {
  average: number | null;
  min: number | null;
  max: number | null;
  count: number;
};

export type VizMeta = {
  metricId: string;
  unit: string;
  bucket: BucketAlias;
  tz: string;
  range: {
    startISO: string;
    endISO: string;
  };
  fill: FillMode;
};

export type VizResponse = {
  metricId: string;
  series: VizSeries[];
  stats: VizStats;
  meta: VizMeta;
};
