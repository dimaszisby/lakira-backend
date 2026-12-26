export const METRIC_NAME_RULE = {
  min: 1,
  max: 128,
};

export const METRIC_UNIT_RULE = {
  min: 1,
  max: 32,
};

export const METRIC_DESCRIPTION_RULE = {
  max: 512,
};

// A metric's chart type and colour: any text, but short. Read by the request schemas and by
// the MetricSettings entity; the table has the same limit, as a CHECK (ADR-0143).
export const METRIC_DISPLAY_TEXT_RULE = {
  max: 64,
};

// How many points `GET /metrics/{id}/trends` returns at most: the newest (ADR-0143).
export const METRIC_TREND_RULE = {
  maxPoints: 1000,
};

export const METRIC_LOG_VALUE_RULE = {
  min: 0,
  max: 1_000_000,
};

// A category's name: its length limits, read by the request schema and by
// MetricCategoryName so the two cannot drift (#388, ADR-0110). Only the schema
// also refuses control characters, so what is no request may still hold one.
export const METRIC_CATEGORY_NAME_RULE = {
  min: 1,
  max: 64,
};

// Color and icon are bounded by their VARCHAR(255) columns, nothing stricter: no format
// (ADR-0110). Read by the request schema and by the value objects, so the two cannot drift
// (#424 K40). `default` is what a category created without one gets.
export const METRIC_CATEGORY_COLOR_RULE = {
  min: 1,
  max: 255,
  default: "#E897A3",
};

export const METRIC_CATEGORY_ICON_RULE = {
  min: 1,
  max: 255,
  default: "📁",
};
