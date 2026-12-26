# Threat Model - 2026-12-26

- Commit: `debadeb`
- Sources: `src/app.ts`, `src/worker.ts`, the routers, the OpenAPI file, the workflows, and the C4 pages in
  `docs/explanation/architecture/`

## 1. System Overview

- **Architecture:** an Express API and a job worker that share one codebase and one PostgreSQL database, with
  Redis for limits, counters and a cache, and RabbitMQ between the two. GitHub Actions builds, tests and starts
  a deploy to Render. The worker is deployed nowhere yet.
- **Primary assets:**
  - A1 accounts: password hashes, sessions, emailed links
  - A2 an organization's data: metrics, logs, settings, categories
  - A3 organization membership and roles
  - A4 the secrets: `JWT_SECRET`, and the database, Redis, broker, mail and Sentry credentials
  - A5 the path from a commit to a running image
  - A6 the service staying up, and the mail address it sends from
- **Internet-facing entry points:** 55 operations in the OpenAPI file. Ten need no access token: eight under
  `/auth`, and `/health` and `/ready`. The docs routes need a signed-in user unless the settings say
  otherwise.
- **Trust boundaries:**
  - B1 a browser or any client to the API
  - B2 one user to another, and one organization to another, inside the API
  - B3 the API and the worker to PostgreSQL, Redis and RabbitMQ
  - B4 the API and the worker to Resend and Sentry
  - B5 a pull request, a package or an action to the workflows
  - B6 GitHub Actions to Render and the staging database

### New since the run of 2026-02-18

That model had five scenarios. Since then the API gained organizations with three roles, invites, email
verification, password reset, an email change that waits for a confirmation, refresh cookies that rotate,
sessions a user can list and end, a switch of organization, a job worker with six queues, Sentry, and a
template that forks inherit.

## 2. Threat Scenarios

| threat_id      | stride_category        | asset  | actor                            | entry_point                                  | trust_boundary | preconditions                                | attack_path                                                                | impact                                       | existing_controls                                                      | proposed_controls               | risk_rating |
| -------------- | ---------------------- | ------ | -------------------------------- | -------------------------------------------- | -------------- | -------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------- | ----------- |
| TM-20261226-01 | Spoofing               | A1     | Anyone                           | `POST /auth/login`                           | B1             | Knows an address                             | Guesses the password, in parallel or from many addresses                   | Account taken over                           | LC-AUTH-01, LC-ABUSE-01, LC-ABUSE-03                                   | See `remediation-plan.md`       | Low         |
| TM-20261226-02 | Spoofing               | A1, A4 | Anyone with one token            | Any signed-in route                          | B1             | Holds a token of their own                   | Finds the signing secret offline, or forges a token with another algorithm | Every account taken over                     | LC-AUTH-02, LC-SESSION-01, LC-RUNTIME-02                               | See `remediation-plan.md`       | Medium      |
| TM-20261226-03 | Elevation of Privilege | A1     | Someone with a stolen session    | `/auth/refresh`, `/auth/switch-org`          | B1             | A refresh cookie or an access token was read | Keeps the session after a logout, a password change or a reset             | Lasting access to the account                | LC-AUTH-04, LC-SESSION-01, LC-ABUSE-03                                 | See `remediation-plan.md`       | Low         |
| TM-20261226-04 | Spoofing               | A1     | Someone who can read old mail    | Reset, verify, change-email and invite links | B1             | An emailed link was read                     | Uses a link twice, late, or after the account changed                      | Account or membership taken                  | LC-AUTH-04, LC-ABUSE-03                                                | See `remediation-plan.md`       | Low         |
| TM-20261226-05 | Information Disclosure | A1     | Anyone                           | Login, register, forgot-password             | B1             | None                                         | Learns from an answer or its timing whether an address has an account      | A list of customers                          | LC-AUTH-03; registration and an email change do tell, and are accepted | None: accepted in `SECURITY.md` | Low         |
| TM-20261226-06 | Information Disclosure | A2     | A member of another organization | Every route that takes an id                 | B2             | An account of their own                      | Sends another organization's id, reads a shared cache entry or a total     | Another customer's data read or changed      | LC-AUTHZ-01, LC-AUTHZ-02                                               | See `remediation-plan.md`       | Low         |
| TM-20261226-07 | Elevation of Privilege | A3     | An admin or a member             | `/memberships/{id}`, invites, `/admin`       | B2             | A role below owner                           | Raises their own role, invites above it, or removes the last owner         | An organization taken over or left ownerless | LC-AUTHZ-02, LC-ABUSE-03                                               | See `remediation-plan.md`       | Low         |
| TM-20261226-08 | Tampering              | A2, A6 | Anyone                           | Request bodies, queries and paths            | B1             | None                                         | Sends SQL, a prototype key, a repeated parameter or an oversized body      | Data changed, or the process stopped         | LC-INPUT-01, LC-INPUT-02, LC-INPUT-03, LC-API-03                       | See `remediation-plan.md`       | Low         |
| TM-20261226-09 | Denial of Service      | A6     | Anyone, or a signed-in user      | Lists, analytics, dummy-data routes          | B1             | None, or an account                          | Asks for the most expensive work, or gets round the limit by address       | The API is slow or down for everyone         | LC-ABUSE-01, LC-ABUSE-02                                               | See `remediation-plan.md`       | Medium      |
| TM-20261226-10 | Denial of Service      | A6     | A signed-in user                 | Invites, change-email, resend, forgot        | B1             | An account, or none                          | Makes the API send mail to addresses it names                              | The sending address loses its reputation     | LC-ABUSE-02                                                            | See `remediation-plan.md`       | Low         |
| TM-20261226-11 | Information Disclosure | A1, A4 | Someone who can read logs        | Logs, Sentry, error answers                  | B4             | Read access to a log, or a caused error      | Finds a token, an address or a query value in a log line or an answer      | Accounts or secrets exposed                  | LC-LOG-01, LC-LOG-02, LC-API-03                                        | See `remediation-plan.md`       | Low         |
| TM-20261226-12 | Tampering              | A2     | Someone who can reach the broker | The six queues                               | B3             | Broker access, or a hop without TLS          | Publishes a job that names another user or organization                    | Data written, or mail sent, as the system    | LC-DATA-02, LC-INPUT-01                                                | See `remediation-plan.md`       | Low         |
| TM-20261226-13 | Information Disclosure | A2, A4 | Someone on the network           | Connections to PostgreSQL, Redis, RabbitMQ   | B3             | A hop without TLS or without a check of it   | Reads or changes what the API and its stores say to each other             | Data and credentials exposed                 | LC-DATA-01, LC-DATA-02, LC-RUNTIME-01                                  | See `remediation-plan.md`       | Medium      |
| TM-20261226-14 | Tampering              | A4, A5 | The owner of a package or action | `npm ci`, an action's tag, the base image    | B5             | A new release, or a moved tag                | Runs code in a workflow that holds staging's secrets, or in the image      | Staging, then every fork, taken over         | LC-SCA-01, LC-SCA-02, LC-SCA-03, LC-CICD-03, LC-RUNTIME-03             | See `remediation-plan.md`       | Medium      |
| TM-20261226-15 | Elevation of Privilege | A5     | Someone who opens a pull request | The workflows                                | B5             | A fork of the public repository              | Runs unreviewed code with a secret or a write token                        | Secrets read, or a release changed           | LC-CICD-01, LC-CICD-02, LC-CICD-03                                     | See `remediation-plan.md`       | Low         |
| TM-20261226-16 | Information Disclosure | A4     | Anyone                           | The public repository and its history        | B5             | None                                         | Finds a secret in a file, an old commit or a closed pull request           | Whatever the secret opens                    | LC-DATA-03                                                             | See `remediation-plan.md`       | Low         |
| TM-20261226-17 | Elevation of Privilege | A4, A6 | An operator, by mistake          | Environment settings                         | B6             | A fork or a new environment                  | Starts with a published secret, no TLS, or limits turned off               | An open deployment                           | LC-RUNTIME-01, LC-RUNTIME-02                                           | See `remediation-plan.md`       | Medium      |

## 3. Prioritized Risks

- Critical: none
- High: none
- Medium: TM-20261226-02, TM-20261226-09, TM-20261226-13, TM-20261226-14, TM-20261226-17
- Low: the other twelve

A rating is what is left with the controls in place. It says how much the scenario matters, not that a hole is
open: `findings-log.md` says what was found.

## Definition of Done

- All high-value assets have at least one mapped scenario.
- Each scenario maps to findings and controls where applicable.
