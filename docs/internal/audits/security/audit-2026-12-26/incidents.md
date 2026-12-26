# Security Audit Incidents - 2026-12-26

No security incident. Two disruptions of the run itself:

## Incident 2026-12-26 - Two integration tests failed on a wrong setting

- Impact: a second run of the integration tests, about four minutes
- Root cause: `RABBITMQ_ENABLED=true` in the clone's `.env.test`, where `.env.test.example` says `false`
- Mitigation: the example's value, and all four parts run again

## Incident 2026-12-26 - One integration test timed out

- Impact: `metric-log-stats.test.ts` passed its 60 seconds while a scan and three other parts were running
- Root cause: an overloaded machine. Alone it took 22 seconds
- Follow-up actions: the steps page says to run the scans apart from the tests

## Definition of Done

- Any audit disruption, false-positive storm, or gating incident is documented with follow-up.
