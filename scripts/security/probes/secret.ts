import { execFileSync } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import type { ProbeResult } from "./client.js";

/**
 * LC-SESSION-01. Whether an access token is signed with a secret anyone can guess:
 * one this repository has published, or a word of a list. It sends nothing, so the
 * owner may give it a token of a deployment, in a file of their own.
 *
 * It never prints a secret, only where the one that fits was published.
 */

const ASSIGNED = /JWT_SECRET["']?\s*[:=]\s*["'`]?([^\s"'`,;)}]+)/g;

/** Every value given to JWT_SECRET in a file git tracks, with where it is. */
const published = (): Map<string, string> => {
  const files = execFileSync("git", ["grep", "-lI", "JWT_SECRET"], {
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  return new Map(
    files.flatMap((file) =>
      [...fs.readFileSync(file, "utf8").matchAll(ASSIGNED)].map(
        ([, value]): [string, string] => [value, file],
      ),
    ),
  );
};

export const secret = (token: string, wordlist?: string): ProbeResult => {
  const [header, payload, signature, ...rest] = token.trim().split(".");
  if (!header || !payload || !signature || rest.length > 0) {
    throw new Error("That is not a token: it has three parts between dots.");
  }
  const { alg } = JSON.parse(Buffer.from(header, "base64url").toString()) as {
    alg?: string;
  };
  if (alg !== "HS256") {
    return {
      checks: 1,
      failures: [`The token is signed with ${alg}, not HS256`],
    };
  }

  const words = published();
  for (const word of wordlist
    ? fs.readFileSync(wordlist, "utf8").split(/\r?\n/)
    : []) {
    if (word && !words.has(word)) words.set(word, "the word list");
  }
  const expected = Buffer.from(signature, "base64url");
  for (const [word, where] of words) {
    const signed = createHmac("sha256", word)
      .update(`${header}.${payload}`)
      .digest();
    if (
      signed.length === expected.length &&
      timingSafeEqual(signed, expected)
    ) {
      return {
        checks: words.size,
        failures: [`The token's secret is published in ${where}`],
      };
    }
  }
  return { checks: words.size, failures: [] };
};
