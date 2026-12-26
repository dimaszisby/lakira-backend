# Control Catalog - ASVS + Top 10 + SSDF Mapping

## Purpose

This catalog maps Lakira backend control domains to OWASP ASVS L2, OWASP Top 10, and NIST SSDF so each audit finding can be traced to an industry-standard baseline.

It has a row for each control of the
[master checklist](./security-audit-master-checklist.md), in its order and with the same mapping. The
framework test fails when one differs. ASVS chapters are those of version 4.0.3.

| Control ID    | Control Domain                  | Control Objective                                                       | OWASP ASVS (L2) | OWASP Top 10 (2021)                            | NIST SSDF (SP 800-218) | Primary Evidence Artifacts           |
| ------------- | ------------------------------- | ----------------------------------------------------------------------- | --------------- | ---------------------------------------------- | ---------------------- | ------------------------------------ |
| LC-ARCH-01    | Architecture & Threat Modeling  | Maintain explicit trust boundaries and threat scenarios                 | V1              | A04 Insecure Design                            | PO.1, PW.1             | `threat-model.md`, `audit-plan.md`   |
| LC-ARCH-02    | Architecture & Threat Modeling  | Keep abuse cases for the assets worth attacking                         | V1              | A04 Insecure Design                            | RV.1                   | `threat-model.md`                    |
| LC-AUTH-01    | Authentication                  | Enforce strong auth workflows and brute-force resistance                | V2              | A07 Identification and Authentication Failures | PW.6                   | auth route tests, findings log       |
| LC-AUTH-02    | Authentication                  | Stop password guessing at the sign-in route                             | V2              | A07 Identification and Authentication Failures | PW.6                   | limiter and lockout tests            |
| LC-AUTH-03    | Authentication                  | Keep from a stranger whether an address has an account                  | V2              | A07 Identification and Authentication Failures | PW.5                   | probe output, `SECURITY.md`          |
| LC-AUTH-04    | Authentication                  | Make a stolen session or an old link useless for taking an account over | V2, V3          | A07 Identification and Authentication Failures | PW.5                   | credential route tests               |
| LC-AUTHZ-01   | Authorization                   | Enforce object-level and function-level access control                  | V4              | A01 Broken Access Control                      | PW.5                   | service/router code evidence         |
| LC-AUTHZ-02   | Authorization                   | Keep role and ownership out of what a request may set                   | V4              | A01 Broken Access Control                      | RV.1                   | Zod schemas, controller refs         |
| LC-SESSION-01 | Session/JWT Security            | Protect token integrity and lifecycle controls                          | V3              | A07 Identification and Authentication Failures | PW.6                   | JWT provider/middleware refs         |
| LC-INPUT-01   | Input Validation                | Validate and constrain all external inputs                              | V5              | A03 Injection                                  | PW.5                   | Zod schemas, middleware refs         |
| LC-INPUT-02   | Input Validation                | Bound the work a request body can cause                                 | V5              | A04 Insecure Design                            | PW.6                   | server config                        |
| LC-INPUT-03   | Input Validation                | Keep input from changing how the server's objects behave                | V5              | A08 Software and Data Integrity Failures       | PW.5                   | probe output, parser refs            |
| LC-API-01     | API Surface Hardening           | Restrict methods, docs exposure, and unsafe defaults                    | V14             | A05 Security Misconfiguration                  | PW.6                   | server config, method guards         |
| LC-API-02     | API Surface Hardening           | Allow a browser only the methods the API has                            | V14             | A05 Security Misconfiguration                  | RV.1                   | CORS config, route refs              |
| LC-API-03     | API Surface Hardening           | Refuse a method no route has, the same way everywhere                   | V14             | A05 Security Misconfiguration                  | RV.1                   | method guards                        |
| LC-DATA-01    | Data Protection & Secrets       | Protect sensitive data at rest/in transit and secret handling           | V9              | A02 Cryptographic Failures                     | PW.4                   | env schema, DB TLS config            |
| LC-DATA-02    | Data Protection & Secrets       | Refuse to start without a secret or a credential                        | V8              | A05 Security Misconfiguration                  | PW.1                   | env schema                           |
| LC-DATA-03    | Data Protection & Secrets       | Keep secrets out of what anyone can clone                               | V2              | A07 Identification and Authentication Failures | PS.1                   | history scan report                  |
| LC-LOG-01     | Logging & Monitoring            | Avoid sensitive leakage and preserve traceability                       | V7              | A09 Security Logging and Monitoring Failures   | RV.3                   | logger config, log samples           |
| LC-LOG-02     | Logging & Monitoring            | Keep internals out of an error answer                                   | V7              | A09 Security Logging and Monitoring Failures   | RV.3                   | error middleware refs                |
| LC-ABUSE-01   | Rate Limiting & Abuse           | Resist brute force, flooding, and expensive query abuse                 | V11             | A04 Insecure Design                            | PW.6                   | limiter config, analytics guards     |
| LC-ABUSE-02   | Rate Limiting & Abuse           | Keep test-only routes out of production                                 | V14             | A05 Security Misconfiguration                  | RV.1                   | router refs, env schema              |
| LC-ABUSE-03   | Rate Limiting & Abuse           | Let a single-use link, a rotation and a counter each count once         | V11             | A04 Insecure Design                            | PW.5                   | side-by-side request tests           |
| LC-SCA-01     | Dependencies & Supply Chain     | Detect and remediate vulnerable dependencies                            | V14.2           | A06 Vulnerable and Outdated Components         | RV.1                   | `dependency-policy.md`, audit output |
| LC-SCA-02     | Dependencies & Supply Chain     | Tell a flaw in production from one in tooling                           | V14.2           | A06 Vulnerable and Outdated Components         | PO.3                   | `dependency-policy.md`               |
| LC-SCA-03     | Dependencies & Supply Chain     | Detect a package that is hostile, not merely flawed                     | V10, V14.2      | A08 Software and Data Integrity Failures       | PW.4                   | package scan report                  |
| LC-CICD-01    | CI/CD Security Gates            | Enforce pre-merge and pre-release security checks                       | V1.14           | A05 Security Misconfiguration                  | PO.4                   | workflow, gate reports               |
| LC-CICD-02    | CI/CD Security Gates            | Refuse a build with an open serious finding                             | V1.14           | A05 Security Misconfiguration                  | RV.1                   | gate report                          |
| LC-CICD-03    | CI/CD Security Gates            | Keep outside code and input from running with the pipeline's rights     | V1.14, V14      | A08 Software and Data Integrity Failures       | PO.5, PS.1             | workflow lint report                 |
| LC-RUNTIME-01 | Runtime Configuration Hardening | Harden env defaults and deployment behavior                             | V1.14           | A05 Security Misconfiguration                  | PW.6                   | env schema, infra settings           |
| LC-RUNTIME-02 | Runtime Configuration Hardening | Degrade safely, and visibly, when Redis is away                         | V14             | A04 Insecure Design                            | RV.1                   | Redis client refs, logs              |
| LC-RUNTIME-03 | Runtime Configuration Hardening | Ship an image whose contents are known                                  | V14             | A06 Vulnerable and Outdated Components         | PW.4                   | image scan report                    |
| LC-IR-01      | Incident Readiness              | Preserve auditability and incident response loop                        | V7              | A09 Security Logging and Monitoring Failures   | PO.5                   | incidents log, decisions log         |
| LC-IR-02      | Incident Readiness              | Carry findings from one audit to the next                               | V1              | A09 Security Logging and Monitoring Failures   | PO.5                   | audit index                          |

## Usage Rules

- Every finding entry must include at least one ASVS, one Top 10, and one SSDF mapping.
- Control IDs in this file are the canonical references for `control-matrix.md` and `findings-log.md`.
- When standards versions change, update this file first, then update templates/checklists.
