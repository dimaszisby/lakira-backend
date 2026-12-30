import {
  createAllowListAttributesProcessor,
  type ViewOptions,
} from "@opentelemetry/sdk-metrics";

/**
 * What a metric may be split by (ADR-0150). Each distinct set of values is a series, and series
 * are what a backend bills, so a name goes here only if its values are few and none comes from
 * a caller: `server.address`, for one, is the `Host` header. `docs/reference/telemetry.md`
 * lists them, and a test keeps the two the same.
 */
export const METRIC_ATTRIBUTES = [
  "http.request.method",
  "http.route",
  "http.response.status_code",
  "error.type",
  "db.system.name",
  "db.operation.name",
  "db.client.connection.state",
  // The app's own queue names, from `job-routes.ts`.
  "messaging.destination.name",
  "nodejs.eventloop.state",
  "v8js.gc.type",
  "v8js.heap.space.name",
  "v8js.resource.type",
];

/** One view over every metric: any other attribute is dropped before it is counted. */
export const METRIC_VIEWS: ViewOptions[] = [
  {
    instrumentName: "*",
    attributesProcessors: [
      createAllowListAttributesProcessor(METRIC_ATTRIBUTES),
    ],
  },
];
