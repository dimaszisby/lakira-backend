import { randomBytes } from "node:crypto";
import {
  freshAddress,
  type Answer,
  type AuditClient,
  type ProbeResult,
} from "./client.js";

/**
 * LC-AUTH-03. Whether an answer tells a stranger that an address has an account: by
 * its status, its body, or how long it takes. Registration and an email change do, as
 * `SECURITY.md` accepts, so they are not here.
 */

/** Each known address is asked for this often: below the lockout, which starts after 5. */
const ROUNDS = 4;
/**
 * The two medians may be this far apart: a quarter, or 8 ms where an answer is fast.
 * A sign-in that skips its hash is some 50 ms and more faster (ADR-0111).
 */
const SHARE = 0.25;
const FLOOR_MS = 8;

/** New each time: the lockout counts an address that has no account as well. */
const stranger = () =>
  `nobody-${randomBytes(5).toString("hex")}@audit.example.com`;

const median = (values: number[]): number =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

const shape = ({ status, text }: Answer) =>
  `${status} ${text.replaceAll(/"(requestId|timestamp)":"[^"]*"/g, '"$1":"…"')}`;

export const enumeration = async (
  client: AuditClient,
): Promise<ProbeResult> => {
  const failures: string[] = [];
  const notes: string[] = [];
  let checks = 0;

  const routes = [
    {
      path: "/auth/login",
      body: (email: string) => ({ email, password: "Wrong-password-1" }),
    },
    { path: "/auth/forgot-password", body: (email: string) => ({ email }) },
  ];

  for (const { path, body } of routes) {
    // Each from an address of its own: the limits per address are another control.
    const ask = async (email: string): Promise<Answer> => {
      const answer = await client.call({
        method: "POST",
        path,
        body: body(email),
        forwardedFor: freshAddress(),
      });
      if (answer.status === 429) {
        throw new Error(
          `POST ${path} was limited, so its answers cannot be compared. Seed again before another run.`,
        );
      }
      return answer;
    };
    // The first answers warm the pool and the hash, and are not counted.
    await ask(stranger());
    await ask(client.seed.members.at(-1)!.email);

    const known: Answer[] = [];
    const unknown: Answer[] = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      for (const email of client.seed.knownAddresses) {
        // In turns, and each first half of the time, so a slow moment falls on both.
        if ((round + known.length) % 2 === 0) {
          known.push(await ask(email));
          unknown.push(await ask(stranger()));
        } else {
          unknown.push(await ask(stranger()));
          known.push(await ask(email));
        }
      }
    }

    checks += 2;
    const answers = [
      new Set(known.map(shape)),
      new Set(unknown.map(shape)),
    ].map((set) => [...set].sort().join("\n"));
    if (answers[0] !== answers[1]) {
      failures.push(
        `POST ${path}: a known address answers\n${answers[0].slice(0, 300)}\nand an unknown one\n${answers[1].slice(0, 300)}`,
      );
    }
    const times = [
      median(known.map((a) => a.ms)),
      median(unknown.map((a) => a.ms)),
    ];
    const line = `POST ${path}: ${times[0].toFixed(1)} ms known, ${times[1].toFixed(1)} ms unknown`;
    notes.push(line);
    if (
      Math.abs(times[0] - times[1]) >
      Math.max(FLOOR_MS, SHARE * Math.max(...times))
    ) {
      failures.push(`${line}: the time tells them apart`);
    }
  }
  return { checks, failures, note: notes.join("; ") };
};
