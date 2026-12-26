# ADR-0146 — An id is read in lower case, and an address keeps the user model's limits

- **Status:** Accepted
- **Date:** 2026-12-26
- **Related:** issue #509. Extends the address rule of
  [ADR-0111](./adr-0111-credential-limits-and-equal-timing.md)
- **Origin:** findings `SEC-20261226-009` and `SEC-20261226-010` of the security audit of 2026-12-26 (Low). The owner
  approved the plan that day

---

## Context

A request schema let two things through that the code behind it does not take as they are.

**An id in capitals.** Postgres reads `ABC…` and `abc…` as one id and answers in lower case. The code compares ids, and
names cache entries, as text. So an id kept as typed named an entry that no write clears, and a read by it answered with
old data. A write by it cleared that entry and left the usual one, so the usual id answered with old data too. A log read
under its own metric was a 404, and the caller's own organization a 403.

**An address the user model refuses.** The model's `isEmail` allows at most 64 characters before the `@`, and at most 63
in each part of the domain, with no hyphen at either end. zod's email check refuses only the leading hyphen. Registration
answered 500. An email change or an invite was accepted, and mailed to an address no account can hold.

## Decision

1. **An id is put in lower case by the schema that checks it.** `zGuid` does both, and every id in a request goes through
   it. An id in capitals stays valid, and is answered as the usual one.
2. **An address is checked with the model's limits.** `EMAIL_RULE.pattern` is zod's own check with the three limits added.
   `zEmail` and the spec's request schemas both read it. Every route that takes an address refuses one that breaks it with
   400 on `email`.
3. **The model keeps its check.** A test generates addresses and asks the model about each one the schema admits.

## Options considered

- **Put the id in lower case where a cache key is built:** the comparisons would still miss, and each new key would have
  to remember it.
- **Refuse an id in capitals:** RFC 9562 allows either case, so a valid request would become a 400.
- **Turn the model's refusal into a 400:** registration would be right, but the email change and the invite would still be
  sent, since neither saves a user.
- **Check addresses with `validator`, the model's library:** it admits forms zod refuses, such as `a%b@example.com`, and the
  spec could not state its rule as a pattern.

## Consequences

- Login and forgot-password answer 400 to such an address, where they treated it as unknown. No account has one: the model
  refused it.
- An entry cached under an id in capitals before this is no longer read, and expires on its own.
- `architecture.test.ts` fails on an id checked any other way, and `credential-rules.test.ts` if the two address rules
  part.
