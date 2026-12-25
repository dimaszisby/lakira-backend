import type { FillMode, VizResponse } from "../../domain/types.js";
import { resolveBucket, BucketAlias } from "../../domain/buckets.js";
import { assertBounds } from "./assert-bounds.js";
import type { VisualizationReadRepository } from "../ports/VisualizationReadRepository.js";

export type GetVisualizationInput = {
  userId: string;
  organizationId: string;
  metricId: string;
  startISO: string;
  endISO: string;
  bucket: BucketAlias;
  tz: string;
  fill?: FillMode;
};

/** Handed in by `buildAnalyticsFeature` from `VIZ_MAX_BUCKETS` (v6-small-items D-04). */
export type GetVisualizationLimits = { maxBuckets: number };

export class GetVisualization {
  constructor(
    private repo: VisualizationReadRepository,
    private limits: GetVisualizationLimits,
  ) {}

  async execute(input: GetVisualizationInput): Promise<VizResponse> {
    const spec = resolveBucket(input.bucket);
    assertBounds(input.startISO, input.endISO, spec, this.limits.maxBuckets);

    const result = await this.repo.fetchVisualization({
      userId: input.userId,
      organizationId: input.organizationId,
      metricId: input.metricId,
      startISO: input.startISO,
      endISO: input.endISO,
      bucket: input.bucket,
      bucketSpec: spec,
      tz: input.tz,
      fill: input.fill ?? "none",
    });

    return result;
  }
}
