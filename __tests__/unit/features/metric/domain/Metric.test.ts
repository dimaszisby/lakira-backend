import { Metric } from "@/features/metric/domain/entities/Metric.js";
import { ZodMessages } from "@/constants/zod/zod-messages.js";

const baseProps = {
  id: "metric-1",
  userId: "user-1",
  name: "Steps",
  defaultUnit: "steps",
  isPublic: true,
  createdAt: new Date("2024-01-01T00:00:00.000Z"),
  updatedAt: new Date("2024-01-01T00:00:00.000Z"),
  categoryId: null,
  originalMetricId: null,
  description: null,
  deletedAt: null,
};

describe("Metric entity", () => {
  it("renames metric with trimming and updates timestamp", () => {
    const metric = Metric.fromPersistence({ ...baseProps });
    const before = metric.updatedAt.getTime();

    metric.rename("  Daily Steps  ");

    expect(metric.name).toBe("Daily Steps");
    expect(metric.updatedAt.getTime()).toBeGreaterThan(before);
  });

  it("throws when renaming to empty value", () => {
    const metric = Metric.fromPersistence({ ...baseProps });
    expect(() => metric.rename("   ")).toThrow(ZodMessages.metric.nameRequired);
  });

  it("enforces description length", () => {
    const metric = Metric.fromPersistence({ ...baseProps });
    const longDescription = "a".repeat(513);
    expect(() => metric.describe(longDescription)).toThrow(
      ZodMessages.metric.descriptionTooLong,
    );
  });

  it("sets default unit with trimming and validation", () => {
    const metric = Metric.fromPersistence({ ...baseProps });
    metric.setDefaultUnit("  km  ");
    expect(metric.defaultUnit).toBe("km");

    expect(() => metric.setDefaultUnit("")).toThrow(
      ZodMessages.metric.unitRequired,
    );
  });
});
