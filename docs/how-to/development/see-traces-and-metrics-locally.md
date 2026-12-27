# See traces and metrics locally

One container holds Grafana and everything behind it. The dashboard that ships with the app opens by itself.

You need Docker with about 1 GB of memory free, and the app running as in
[Getting started](../../tutorials/getting-started.md).

## Start it

```bash
docker compose --profile observability up -d grafana
```

Tell the app where to send, in `.env`:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

Start the app with `npm run dev`. It logs `[TELEMETRY] Sending traces and metrics.` For the Compose `app` service, use
`http://grafana:4318` instead: inside a container, `localhost` is that container.

Open **<http://localhost:3001>** and use the API. The slow requests show up within seconds. The graphs need two or three
minutes, since each point is a rate over several measurements.

Only this machine can reach it. It has no login, and its data goes when the container does.

## Follow one request

1. Make a request and look at the terminal. While telemetry is on, each line of a request ends its prefix with its trace:

   ```text
   2026-12-27T07:32:38.840Z [2c5d2144-…] [trace 456e6c2586a1288d1aaf2bd4490df3e9] [HTTP]: http_request
   ```

2. In Grafana, open **Explore**, choose **Tempo** and paste the id under **TraceQL**.
3. Each bar is a step, as long as it took. A request with many short `postgresql SELECT` bars in a row is asking the
   database in a loop.

Outside development the ids are the fields `trace_id` and `span_id` of the JSON line. An error in Sentry carries the
same id, under **Trace**.

## Add a metric of your own

Count something the business cares about, such as sign-ups:

```ts
import { metrics } from "@opentelemetry/api";

const signUps = metrics
  .getMeter("authentication")
  .createCounter("app.sign_ups", { description: "Accounts created" });

signUps.add(1);
```

- **Where:** in a feature's `infrastructure/`, behind a port that the use case calls, as an email is sent. Lint refuses
  the import in `domain/` and `application/`.
- **When telemetry is off** it does nothing, so it needs no `if`.
- **To split it,** by plan for example, pass `signUps.add(1, { "app.plan": plan })` and add `app.plan` to
  `METRIC_ATTRIBUTES`. Any name not listed there is dropped. See
  [Adding to the lists](../../reference/telemetry.md#adding-to-the-lists) for what must not be one.
- **In Prometheus** it is `app_sign_ups_total`.

## Change the dashboard

Edit it in Grafana, then **Export** it as JSON over `observability/dashboards/api-overview.json`. A test checks that it
names only metrics the app sends, and doesn't name the app, so that a fork can use it as it is.

## Stop it

```bash
docker compose --profile observability rm -sfv grafana
```

Clear `OTEL_EXPORTER_OTLP_ENDPOINT` too. Left set with nothing listening, the app logs one warning and works as usual.
