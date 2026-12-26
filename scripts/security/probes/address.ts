import { randomInt } from "node:crypto";
import { freshAddress, type AuditClient, type ProbeResult } from "./client.js";

/**
 * LC-ABUSE-01. What the per-address limits take for the client's address, with one
 * proxy in front (`TRUST_PROXY=1`): the last address of `X-Forwarded-For`, which the
 * proxy writes. The first ones are the client's own words.
 *
 * It spends the sign-in route's budget with requests that are refused before any
 * password is compared, and looks at when the first 429 comes.
 */

const hex = () => randomInt(0x1_0000).toString(16);

export const address = async (client: AuditClient): Promise<ProbeResult> => {
  const ask = (forwardedFor: string) =>
    client.call({
      method: "POST",
      path: "/auth/login",
      body: {},
      forwardedFor,
    });

  const first = await ask(freshAddress());
  const limit = Number(
    first.headers.get("ratelimit-limit") ??
      /limit=(\d+)/.exec(first.headers.get("ratelimit") ?? "")?.[1],
  );
  if (!Number.isInteger(limit) || limit > 1000) {
    throw new Error(
      `The sign-in route does not say its limit, or it is too high to reach (${limit}).`,
    );
  }

  /** How many are let through before the first 429, of one more than the limit. */
  const letThrough = async (at: (i: number) => string): Promise<number> => {
    for (let i = 0; i <= limit; i += 1) {
      if ((await ask(at(i))).status === 429) return i;
    }
    return limit + 1;
  };

  const client4 = freshAddress();
  const network = `2001:db8:${hex()}:${hex()}`;
  const cases = [
    {
      what: "a client that invents an address in front of its own",
      at: () => `${freshAddress()}, ${client4}`,
      counted: true,
    },
    {
      what: "a client that moves within its IPv6 /64",
      at: () => `${network}:${hex()}:${hex()}:${hex()}:${hex()}`,
      counted: true,
    },
    {
      what: "an IPv4 client that writes its address as IPv6",
      at: ((mapped) => (i: number) => (i % 2 ? mapped : `::ffff:${mapped}`))(
        freshAddress(),
      ),
      counted: true,
    },
    // The control: with no 429 for these, the ones above are not a global limit.
    {
      what: "as many clients as requests",
      at: () => freshAddress(),
      counted: false,
    },
  ];

  const failures: string[] = [];
  for (const { what, at, counted } of cases) {
    const passed = await letThrough(at);
    if (passed !== (counted ? limit : limit + 1)) {
      failures.push(
        counted
          ? `${what} is not held to the limit: ${passed} of ${limit + 1} let through`
          : `Control: ${what} share one budget: ${passed} of ${limit + 1} let through`,
      );
    }
  }
  return { checks: cases.length, failures, note: `sign-in limit ${limit}` };
};
