# Turn on observability

The checklist for a deployed app: errors, traces, metrics, a dashboard and alerts. Everything is in the code already and
off. It takes about an hour, most of it in other services' settings.

Do it on staging first. To see it on your own machine before that, follow
[See traces and metrics locally](../development/see-traces-and-metrics-locally.md).

## 1. Errors, in Sentry

- [ ] Create a Sentry project for Node, and copy its DSN.
- [ ] Set `SENTRY_DSN` where the app runs. Leave `SENTRY_TRACES_SAMPLE_RATE` unset: with step 2 done, the app refuses to
      start with it above 0.
- [ ] Use one project per environment, or filter by the environment, which each error carries.

## 2. Somewhere to send traces and metrics

Anything that takes OpenTelemetry's OTLP over HTTP works. Two usual choices:

| Choice                                 | Good for                                        | You need                            |
| -------------------------------------- | ----------------------------------------------- | ----------------------------------- |
| A hosted one, such as Grafana Cloud    | One small app. Its free plan is enough to start | Its OTLP address and a token        |
| Your own Grafana, Tempo and Prometheus | A server of your own, with memory to spare      | An OpenTelemetry Collector in front |

The local container in `docker-compose.yml` is not a third: it has no login and loses its data.

For Grafana Cloud, open your stack in the portal and choose **OpenTelemetry**. It shows the address and the instance ID,
and makes a token.

- [ ] The address is the base one, without `/v1/traces`. Grafana Cloud's ends in `/otlp`.
- [ ] The token may only write. The app never reads anything back.

## 3. The settings

- [ ] `OTEL_EXPORTER_OTLP_ENDPOINT` is the address. Use `https://`, unless the traffic stays on a private network.
- [ ] `OTEL_EXPORTER_OTLP_HEADERS` is the credential, marked as a secret in your platform. For Grafana Cloud it is
      `Authorization=Basic <text>`, where `<text>` is this command's output:

  ```bash
  printf '%s' '<instance-id>:<token>' | base64 | tr -d '\n'
  ```

- [ ] `OTEL_TRACES_SAMPLER_ARG` stays unset, which traces every request. On a busy app set a share, such as `0.1`. The
      metrics still count every request.
- [ ] Set all of them for the worker too, if you run it.
- [ ] The start command has `--import ./dist/instrument.js`. `npm start`, `npm run start:staging` and the Docker image
      have it. A command you wrote yourself may not.

A value that is wrong stops the app at start-up, with a message that names the setting and not the value.

## 4. Check that it arrives

- [ ] The log says `[TELEMETRY] Sending traces and metrics.` Any of these instead tells you what is wrong:

| The log says                                                        | What to do                                                |
| ------------------------------------------------------------------- | --------------------------------------------------------- |
| `no traces or metrics are sent: this process was started without` … | Add the `--import` to the start command                   |
| `The collector is not taking data (401)`                            | The credential is wrong, or was encoded with a line break |
| `The collector is not taking data (404)`                            | The address is wrong. Look for a missing `/otlp`          |
| `The collector is not taking data (ENOTFOUND)`                      | The host name is wrong                                    |

- [ ] Memory: compare the app's use before and after on your platform's graph. This app took 20 MB more when idle and
      80 MB more under load. On a server with 512 MB, watch it for a day.

## 5. The dashboard

- [ ] In Grafana, **Dashboards → New → Import**, and upload `observability/dashboards/api-overview.json`.
- [ ] Choose the service, the Prometheus data source and the Tempo one at the top. Every panel but **Slow requests** has
      data within five minutes of use. The last row is about the job queue and stays empty where it is off: choose the
      worker for **Job slots**, and the API for the two beside it.

## 6. The alerts

`observability/alerts/api.rules.yml` has eight, in Prometheus's format:

| Alert                          | It fires when                                           |
| ------------------------------ | ------------------------------------------------------- |
| `ApiErrors`                    | More than 5% of requests fail, for 5 minutes            |
| `ApiSlow`                      | 1 request in 20 takes over a second, for 10 minutes     |
| `DatabaseConnectionsExhausted` | Requests wait for a database connection, for 5 minutes  |
| `RefusedRequestsSpike`         | More than one 401, 403 or 429 a second, for 5 minutes   |
| `EventLoopSlow`                | Node is blocked for over 0.1 s at a time, for 5 minutes |
| `NoWorkerForJobs`              | No worker listens to a queue, for 5 minutes             |
| `JobQueueBackingUp`            | More than 10 jobs wait in one queue, for 10 minutes     |
| `JobsWaitForASlot`             | Jobs wait for a slot in the worker, for 10 minutes      |

The last three are about the job queue, and stay silent where it is off. They have to be loaded before a worker carries your
emails: with `RABBITMQ_ENABLED` on and no worker running, emails are queued and never sent, and nothing else says so.

- [ ] Load them. In Grafana, **Alerting → Alert rules → Import to Grafana-managed rules**, with the YAML file as the source
      and your Prometheus as the data source. In a Prometheus of your own, name the file under `rule_files`.
- [ ] Give them somewhere to go: a contact point with your email or chat, and a notification policy that uses it.
- [ ] Send a test from the contact point, and see it arrive.
- [ ] After a week of normal use, set each number just above what the dashboard shows as normal. An alert that fires every
      day is soon ignored.
- [ ] Have something outside the app call `/api/v1/health` every few minutes. An app that is down sends nothing, so none of
      these fires.

## 7. Privacy

- [ ] Read [what never leaves](../../reference/telemetry.md#what-never-leaves). Traces hold no personal data by design.
- [ ] Look at one trace with your own eyes, from a request that had an email address in it, and check that it isn't there.
- [ ] Name both services as processors in your privacy policy, if yours needs that.

## Turn it off

Clear `OTEL_EXPORTER_OTLP_ENDPOINT` and restart. No SDK is loaded then, and nothing else changes.
