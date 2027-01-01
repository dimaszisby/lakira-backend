# Telemetry — what the app sends

Every trace attribute and metric that leaves the app when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, and what never does.
With it unset, nothing is sent and no OpenTelemetry SDK is loaded.

- **To turn it on:** [Turn on observability](../how-to/operations/turn-on-observability.md)
- **To see it on your machine:** [See traces and metrics locally](../how-to/development/see-traces-and-metrics-locally.md)
- **Why it is this way:** [ADR-0149](../explanation/decisions/adr-0149-telemetry-starts-before-the-app.md) and
  [ADR-0150](../explanation/decisions/adr-0150-telemetry-passes-an-allowlist.md)

## Settings

The three that `src/config/zodEnv.ts` checks are in [`configuration.md`](./configuration.md#traces-and-metrics). The
exporters also read some of OpenTelemetry's own variables:

| Variable                                                                    | What it sets                              |
| --------------------------------------------------------------------------- | ----------------------------------------- |
| `OTEL_EXPORTER_OTLP_COMPRESSION`                                            | `gzip` or `none`                          |
| `OTEL_EXPORTER_OTLP_CERTIFICATE`                                            | A private certificate authority, a file   |
| `OTEL_EXPORTER_OTLP_CLIENT_CERTIFICATE` and `OTEL_EXPORTER_OTLP_CLIENT_KEY` | A certificate of the app's own, two files |

Each also has a form for one signal, with `TRACES_` or `METRICS_` after `OTLP_`, which wins. A
header in `OTEL_EXPORTER_OTLP_TRACES_HEADERS` or `OTEL_EXPORTER_OTLP_METRICS_HEADERS` is added to that signal's requests.

With `HTTP_PROXY` or `HTTPS_PROXY` set, the exporters go through that proxy, except to what `NO_PROXY` names.

No variable of the library's changes what is sent, or to which address: `src/telemetry/start.ts` sets the address and the
timeout itself.

## Who is sending

| Attribute                     | Value                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| `service.name`                | `<app>-api` or `<app>-worker`, where `<app>` is `APP_NAME` without `-backend`        |
| `service.version`             | The commit, from `APP_RELEASE`                                                       |
| `service.instance.id`         | Random, new at each start, so two processes that count the same thing are told apart |
| `deployment.environment.name` | `NODE_ENV`                                                                           |

In Prometheus, `service.name` is the label `job`, and `service.instance.id` is `instance`.

## Traces

One trace per request, and one per queued job. Its steps are the request itself, each database query, each Redis command,
each message published and each call to another service.

| Attribute                        | Example                        | On                                                  |
| -------------------------------- | ------------------------------ | --------------------------------------------------- |
| `http.request.method`            | `GET`                          | Requests in and out                                 |
| `http.route`                     | `/api/v1/metrics/:id`          | Requests in. Absent when no route matched           |
| `http.response.status_code`      | `200`                          | Requests in and out                                 |
| `error.type`                     | `500`, `ECONNREFUSED`          | Anything that failed                                |
| `server.address`                 | `db.internal`                  | What the app calls. Never on a request in           |
| `server.port`                    | `5432`                         | What the app calls. Never on a request in           |
| `db.system.name`                 | `postgresql`, `redis`          | Database and Redis steps                            |
| `db.namespace`                   | `my_app_production`            | Database steps                                      |
| `db.operation.name`              | `SELECT`, `GET`                | Database and Redis steps                            |
| `messaging.system`               | `rabbitmq`                     | Messages                                            |
| `messaging.destination`          | `my-app.jobs`                  | Messages                                            |
| `messaging.operation`            | `process`                      | Messages received                                   |
| `messaging.rabbitmq.routing_key` | `auth.send-verification-email` | Messages                                            |
| `messaging.message_id`           | A UUID                         | Messages. The same in the API's trace and the job's |

A failed step also has an event named `exception`, holding `exception.type` alone.

## Metrics

Sent once a minute, and every 10 seconds when `NODE_ENV` is `development`. Every request is counted, whatever share of
them is traced.

| Metric                                  | In Prometheus                                 | What it says                                                 |
| --------------------------------------- | --------------------------------------------- | ------------------------------------------------------------ |
| `http.server.request.duration`          | `http_server_request_duration_seconds`        | How long requests took, and so how many there were           |
| `http.client.request.duration`          | `http_client_request_duration_seconds`        | The same for calls to other services                         |
| `db.client.operation.duration`          | `db_client_operation_duration_seconds`        | How long queries and Redis commands took                     |
| `db.client.connection.count`            | `db_client_connection_count`                  | Connections in Sequelize's pool, `used` and `idle`           |
| `db.client.connection.max`              | `db_client_connection_max`                    | The most the pool may hold (`DB_POOL_MAX`)                   |
| `db.client.connection.pending_requests` | `db_client_connection_pending_requests`       | Callers waiting for a connection                             |
| `jobs.slots.used`                       | `jobs_slots_used`                             | Jobs the worker is running, each holding a slot              |
| `jobs.slots.waiting`                    | `jobs_slots_waiting`                          | Jobs the worker has taken that wait for a slot               |
| `jobs.slots.max`                        | `jobs_slots_max`                              | The most it runs at once (`DB_POOL_MAX`)                     |
| `jobs.queue.waiting`                    | `jobs_queue_waiting`                          | Jobs in a queue that no worker has taken                     |
| `jobs.queue.consumers`                  | `jobs_queue_consumers`                        | Workers listening to a queue. Not sent for the parking queue |
| `nodejs.eventloop.delay.min`            | `nodejs_eventloop_delay_min_seconds`          | How late Node gets to its next piece of work: the shortest   |
| `nodejs.eventloop.delay.max`            | `nodejs_eventloop_delay_max_seconds`          | The longest                                                  |
| `nodejs.eventloop.delay.mean`           | `nodejs_eventloop_delay_mean_seconds`         | The average                                                  |
| `nodejs.eventloop.delay.stddev`         | `nodejs_eventloop_delay_stddev_seconds`       | How much it varies                                           |
| `nodejs.eventloop.delay.p50`            | `nodejs_eventloop_delay_p50_seconds`          | Half were shorter                                            |
| `nodejs.eventloop.delay.p90`            | `nodejs_eventloop_delay_p90_seconds`          | 90 of 100 were shorter                                       |
| `nodejs.eventloop.delay.p99`            | `nodejs_eventloop_delay_p99_seconds`          | 99 of 100 were shorter                                       |
| `nodejs.eventloop.time`                 | `nodejs_eventloop_time_seconds_total`         | Time spent `active` and `idle`                               |
| `nodejs.eventloop.utilization`          | `nodejs_eventloop_utilization_ratio`          | The active share, 0 to 1. The one metric every process sends |
| `v8js.gc.duration`                      | `v8js_gc_duration_seconds`                    | How long clearing memory took                                |
| `v8js.memory.heap.used`                 | `v8js_memory_heap_used_bytes`                 | Memory in use                                                |
| `v8js.memory.heap.space.size`           | `v8js_memory_heap_space_size_bytes`           | Memory set aside                                             |
| `v8js.memory.heap.space.available_size` | `v8js_memory_heap_space_available_size_bytes` | Of that, what is free                                        |
| `v8js.memory.heap.space.physical_size`  | `v8js_memory_heap_space_physical_size_bytes`  | What the machine really gave                                 |
| `v8js.resource.active`                  | `v8js_resource_active`                        | Timers, sockets and the like that are open                   |

The worker sends the three `jobs.slots`. The API sends the two `jobs.queue`, which it reads from the broker every 30
seconds: a worker that is down could not say so. Several API processes report the same queue, so take the highest, not the
sum. While the broker is away, and with `RABBITMQ_ENABLED` off, neither is sent.

A job frees its slot before it sends its email, so jobs behind a slow email provider show in `jobs.queue.waiting` and not in
`jobs.slots.waiting`. Jobs waiting for a retry are in neither.

A duration is a histogram: Prometheus stores it as three series, ending in `_bucket`, `_count` and `_sum`.

A metric is split by these and nothing else:

| Attribute                    | Example                               |
| ---------------------------- | ------------------------------------- |
| `http.request.method`        | `GET`                                 |
| `http.route`                 | `/api/v1/metrics/:id`                 |
| `http.response.status_code`  | `200`                                 |
| `error.type`                 | `500`                                 |
| `db.system.name`             | `postgresql`                          |
| `db.operation.name`          | `SELECT`                              |
| `db.client.connection.state` | `used`                                |
| `messaging.destination.name` | `my-app.auth.send-verification-email` |
| `nodejs.eventloop.state`     | `active`                              |
| `v8js.gc.type`               | `minor`                               |
| `v8js.heap.space.name`       | `old_space`                           |
| `v8js.resource.type`         | `Timeout`                             |

## What never leaves

- An email address, a name, a user's id, a token, a cookie or any other header
- A query string, a URL, or the path of a request that no route matched
- The text of a SQL statement, a value in one, or a Redis key
- The caller's network address or browser
- An error's message or stack. Sentry has those, cleaned
- Requests to `/api/v1/health` and `/api/v1/ready`

## What a caller can't do

- **Choose a trace's id, or have a request recorded.** An incoming `traceparent` isn't read, and none is sent.
- **Create new series.** The `Host` header, an unknown path and an unknown method reach no metric as they were sent.

## Adding to the lists

The lists are `SPAN_ATTRIBUTES` in `src/telemetry/scrubbing-exporter.ts` and `METRIC_ATTRIBUTES` in
`src/telemetry/metric-views.ts`. Add a name there and here; a test fails while they differ. Each new value of a metric's
attribute is a new series to store and pay for, so never add one that a caller writes, or one with a value per user.
