import { METRIC_CATEGORY_ICON_RULE } from "@/shared/constants/metric-constraints.js";
import { checkedDisplayText } from "./display-text.js";

export class MetricCategoryIcon {
  private constructor(private readonly value: string) {}

  static create(raw?: string) {
    return new MetricCategoryIcon(
      checkedDisplayText("Icon", raw, METRIC_CATEGORY_ICON_RULE),
    );
  }

  toString() {
    return this.value;
  }
}
