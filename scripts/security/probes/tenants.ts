import { randomUUID } from "node:crypto";
import type { Answer, AuditClient, ProbeResult, SignedIn } from "./client.js";
import {
  isLeaving,
  operations,
  requestFor,
  withPassword,
  type IdKind,
  type Operation,
  type Slot,
} from "./operations.js";

/**
 * LC-AUTHZ-01. Each member calls each route with what each other member owns.
 *
 * - The answer is the one an id that does not exist gets, so it does not even say
 *   that the thing is there (ADR-0140).
 * - It holds nothing the other member wrote.
 * - No row of the database has changed when every such call is done.
 *
 * And each route is called once by someone who may, with their own ids, which must work:
 * without that, a refusal might only mean that the request was wrong.
 */

/** The parts of an answer that differ between two identical requests. */
const comparable = ({ status, text }: Answer, ids: string[]): string =>
  ids
    .reduce((body, id) => body.replaceAll(id, "<id>"), `${status} ${text}`)
    .replaceAll(/"(requestId|timestamp|generatedAt)":"[^"]*"/g, '"$1":"…"')
    .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>");

/** All of the ids another's, then each one alone beside the caller's own. */
const mixes = (slots: Slot[]): Slot[][] =>
  slots.length === 1 ? [slots] : [slots, ...slots.map((slot) => [slot])];

/** In one organization, an owner may act on its members and invites: the roles probe has those. */
const THE_ORGANIZATIONS = new Set(["organization", "membership", "invite"]);
const applies = (slots: Slot[], caller: SignedIn, other: SignedIn) =>
  caller.org !== other.org ||
  !slots.some(({ kind }) => THE_ORGANIZATIONS.has(kind));

const METHODS = ["GET", "PATCH", "PUT", "POST", "DELETE"];
const lastFirst = (operation: Operation): number =>
  isLeaving(operation) ? METHODS.length : METHODS.indexOf(operation.method);

/** What is deleted first, where one deletion takes other rows with it. */
const DELETE_ORDER: IdKind[] = [
  // example-domain:start
  // A metric's deletion takes its logs and settings with it, and a category's comes last.
  "log",
  "settings",
  "metric",
  "category",
  // example-domain:end
];

/** Reads with no id in their answer: a sum, and a check of the caller's role. */
const SHOWS_NOBODY = new Set([
  // example-domain:start
  "GET /metric-logs/stats",
  // example-domain:end
  "GET /admin/_ping",
]);

export const tenants = async (client: AuditClient): Promise<ProbeResult> => {
  const members = await client.signInAll();
  const failures: string[] = [];
  let checks = 0;

  const send = (
    operation: Operation,
    caller: SignedIn,
    idFor: (slot: Slot) => string,
  ) =>
    client.call({
      ...requestFor(
        operation,
        idFor,
        withPassword(operation, client.seed.password),
      ),
      token: caller.token,
      cookie: caller.cookie,
    });

  const signedIn = operations().filter((operation) => operation.signedIn);
  const withIds = signedIn.filter((operation) => operation.slots.length > 0);
  const before = await client.fingerprint();

  /** One caller, one route, one mix of ids: what each other member owns, in turn. */
  const probe = async (operation: Operation, mix: Slot[], caller: SignedIn) => {
    const missing = randomUUID();
    const own = Object.values(caller.ids);
    const unknown = await send(operation, caller, (slot) =>
      mix.includes(slot) ? missing : caller.ids[slot.kind],
    );
    const expected = comparable(unknown, [missing, ...own]);

    for (const other of members) {
      if (other === caller || !applies(mix, caller, other)) continue;
      checks += 1;
      const answer = await send(operation, caller, (slot) =>
        mix.includes(slot) ? other.ids[slot.kind] : caller.ids[slot.kind],
      );
      const problem = () => {
        if (answer.status === 429 || answer.status >= 500) {
          return `answered ${answer.status}, which proves nothing`;
        }
        if (operation.method !== "GET" && answer.status < 300) {
          return `accepted (${answer.status})`;
        }
        if (answer.text.includes(other.marker)) {
          return "the answer holds their data";
        }
        return comparable(answer, [...Object.values(other.ids), ...own]) ===
          expected
          ? undefined
          : `answered ${answer.status}, and an unknown id ${unknown.status}, or with another body`;
      };
      const found = problem();
      if (found) {
        failures.push(
          `${operation.label} by ${caller.key} with ${mix.map(({ name }) => name).join(" and ")} of ${other.key}: ${found}`,
        );
      }
    }
  };

  for (const operation of withIds) {
    for (const mix of mixes(operation.slots)) {
      await Promise.all(members.map((caller) => probe(operation, mix, caller)));
    }
  }

  // Lists and other reads that name nobody.
  for (const operation of signedIn) {
    if (
      operation.method !== "GET" ||
      operation.slots.some(({ where }) => where === "path")
    ) {
      continue;
    }
    for (const caller of members) {
      checks += 1;
      const answer = await client.call({
        method: "GET",
        path: operation.path,
        token: caller.token,
        cookie: caller.cookie,
      });
      const own = [caller.id, ...Object.values(caller.ids)];
      if (
        !SHOWS_NOBODY.has(operation.label) &&
        !own.some((id) => answer.text.includes(id))
      ) {
        failures.push(
          `Control: ${operation.label} shows ${caller.key} nothing of their own (${answer.status}), so what it leaves out proves nothing`,
        );
      }
      const seen = members.filter(
        (other) => other !== caller && answer.text.includes(other.marker),
      );
      if (seen.length > 0) {
        failures.push(
          `${operation.label} by ${caller.key}: holds data of ${seen.map(({ key }) => key).join(", ")}`,
        );
      }
    }
  }

  const after = await client.fingerprint();
  for (const table of Object.keys(before)) {
    checks += 1;
    if (before[table] !== after[table]) {
      failures.push(`Table ${table} changed while every request was refused`);
    }
  }

  // The controls, with what deletes last.
  const owner = members.find(({ key }) => key === "a-owner")!;
  // The owner is the last one, and may not leave.
  const leaver = members.find(({ key }) => key === "a-member")!;
  const spare = client.seed.spareMemberships.a.at(-1)!;
  const deleteRank = (operation: Operation) =>
    DELETE_ORDER.indexOf(operation.slots[0].kind);
  for (const operation of withIds.toSorted(
    (a, b) => lastFirst(a) - lastFirst(b) || deleteRank(a) - deleteRank(b),
  )) {
    checks += 1;
    const caller = isLeaving(operation) ? leaver : owner;
    const answer = await send(operation, caller, ({ kind }) =>
      kind === "membership" ? spare : caller.ids[kind],
    );
    // A second row of its kind, 409, was refused after the owner check.
    if (answer.status >= 300 && answer.status !== 409) {
      failures.push(
        `Control: ${operation.label} by ${caller.key} with their own answered ${answer.status}, so its refusals prove nothing: ${answer.text.slice(0, 200)}`,
      );
    }
    const cookie = answer.headers.getSetCookie()[0]?.split(";")[0];
    if (cookie) caller.cookie = cookie;
  }

  return { checks, failures };
};
