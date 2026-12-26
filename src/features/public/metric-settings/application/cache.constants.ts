import { cursorCacheNamespace } from "@/shared/cache/keys.js";

export const METRIC_SETTINGS_CURSOR_FEATURE = "metric-settings";
// 3: keys now carry filter.isActive and q (kit list-cache-key-filters, D-04).
// Entries written under the v2 key could hold one filter's page under a key
// every value of that filter shared.
// 4: string segments are encoded, so free text cannot stand for another segment
// (query-values-mean-what-they-say D-03); a v3 entry is never read.
// 5: `q`, which the list never searched by, is gone from the key and the page (ADR-0143).
export const METRIC_SETTINGS_CURSOR_VERSION = 5;

// `GET /metric-settings/:id`. Its route builds the key and every settings write deletes
// it, both from here (api-tooling-residuals D-03).
export const metricSettingEntryKey = (
  organizationId: string,
  userId: string,
  settingsId: string,
): string => `metricSetting:${organizationId}:${userId}:${settingsId}`;

/** Every entry of the user's in the organization. */
export const allMetricSettingEntriesPattern = (
  organizationId: string,
  userId: string,
): string => metricSettingEntryKey(organizationId, userId, "*");

/** Every cached list page of the user's in the organization, in every version. */
export const metricSettingsListPattern = (
  userId: string,
  organizationId: string,
): string =>
  `${cursorCacheNamespace(METRIC_SETTINGS_CURSOR_FEATURE, "*")}:${userId}:org:${organizationId}:*`;
