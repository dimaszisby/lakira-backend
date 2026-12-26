import { ValidationError } from "@/shared/domain/errors/DomainError.js";
import type { BucketSpec } from "../../domain/buckets.js";

/** The range a chart may ask for: a real one, of at most `maxBuckets` (#437 J49). */
export function assertBounds(
  startISO: string,
  endISO: string,
  spec: BucketSpec,
  maxBuckets: number,
) {
  const start = Date.parse(startISO);
  const end = Date.parse(endISO);

  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    throw new ValidationError("Invalid date range");
  }

  const est = Math.ceil((end - start) / spec.approxMs) + 2;
  if (est > maxBuckets) {
    throw new ValidationError(
      `Range too large for ${spec.iso} (~${est} buckets, max=${maxBuckets})`,
    );
  }
}
