import { METRIC_CATEGORY_COLOR_RULE } from "@/shared/constants/metric-constraints.js";
import { checkedDisplayText } from "./display-text.js";

export class MetricCategoryColor {
  private constructor(private readonly value: string) {}

  static create(raw?: string) {
    return new MetricCategoryColor(
      checkedDisplayText("Color", raw, METRIC_CATEGORY_COLOR_RULE),
    );
  }

  toString() {
    return this.value;
  }
}
