import { ValidationError } from "@/shared/domain/errors/DomainError.js";

const HEX_REGEX = /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/;

export class MetricCategoryColor {
  private constructor(private readonly value: string) {}

  static create(raw?: string) {
    // The default was "#E897A3.js", an import rewrite that reached a string, which
    // failed the check below (#320).
    const color = raw?.trim() || "#E897A3";
    if (!HEX_REGEX.test(color)) {
      throw new ValidationError("Color must be a valid hex code");
    }
    return new MetricCategoryColor(color);
  }

  toString() {
    return this.value;
  }
}
