import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  requireAuditDatabase,
  requireLocalHost,
  requireLocalUrl,
} from "./audit-target.js";
import { AUDIT_DIR, SEED_FILE, type AuditSeed } from "./audit-seed.js";
import { address } from "./probes/address.js";
import { AuditClient, type ProbeResult } from "./probes/client.js";
import { enumeration } from "./probes/enumeration.js";
import { prototype } from "./probes/prototype.js";
import { roles } from "./probes/roles.js";
import { secret } from "./probes/secret.js";
import { tenants } from "./probes/tenants.js";

/**
 * The security audit's live checks, against the built API on this machine and the
 * database `npm run security:audit:seed` made (#349). What each one proves, and how
 * to start the API, is in `docs/how-to/security/test-the-security-controls.md`.
 *
 *   npm run security:audit:probe                       every probe
 *   npm run security:audit:probe -- tenants roles      these
 *   npm run security:audit:probe -- secret --token-file <file> [--wordlist <file>]
 *
 * It exits 1 if a probe fails or could not run. A run uses the seed up: seed again,
 * and start the API again, before the next.
 */

const LIVE = { address, enumeration, prototype, roles, tenants };
type Name = keyof typeof LIVE | "secret";
// `tenants` deletes one member's data at its end, and `prototype` may leave the process
// changed, so they come last.
const NAMES: Name[] = [
  "address",
  "enumeration",
  "secret",
  "roles",
  "tenants",
  "prototype",
];

const isName = (name: string): name is Name =>
  (NAMES as string[]).includes(name);

const readSeed = (): AuditSeed => {
  if (!fs.existsSync(SEED_FILE)) {
    throw new Error("There is no seed. Run npm run security:audit:seed first.");
  }
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, "utf8")) as AuditSeed;
  requireLocalHost("The seed's database host", seed.connection.host);
  requireAuditDatabase(seed.connection.database);
  return seed;
};

const main = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "base-url": { type: "string" },
      "token-file": { type: "string" },
      wordlist: { type: "string" },
    },
  });
  const unknown = positionals.filter((name) => !isName(name));
  if (unknown.length > 0) {
    throw new Error(
      `No probe is called ${unknown.join(", ")}. There are: ${NAMES.join(", ")}.`,
    );
  }
  const chosen = NAMES.filter(
    (name) => positionals.length === 0 || positionals.includes(name),
  );
  const tokenFile = values["token-file"];

  // A token from a file needs no API, so nothing else is read for it.
  const client =
    tokenFile && chosen.every((name) => name === "secret")
      ? undefined
      : ((seed) =>
          new AuditClient(
            requireLocalUrl(
              values["base-url"] ?? `http://127.0.0.1:${seed.port}`,
            ),
            seed,
          ))(readSeed());

  const run = async (name: Name): Promise<ProbeResult> => {
    if (name !== "secret") return LIVE[name](client!);
    const token = tokenFile
      ? fs.readFileSync(tokenFile, "utf8")
      : (await client!.signIn(client!.seed.members[0])).token;
    return secret(token, values.wordlist);
  };

  const results: Record<string, ProbeResult & { seconds: number }> = {};
  for (const name of chosen) {
    const started = performance.now();
    const result = await run(name).catch((error: unknown) => ({
      checks: 0,
      failures: [`Could not run: ${String(error)}`],
    }));
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    results[name] = { ...result, seconds };
    const verdict = result.failures.length === 0 ? "pass" : "FAIL";
    const note = "note" in result && result.note ? ` (${result.note})` : "";
    console.log(
      `${verdict}  ${name}: ${result.checks} checks in ${seconds} s${note}`,
    );
    for (const failure of result.failures.slice(0, 20))
      console.log(`      ${failure}`);
    if (result.failures.length > 20) {
      console.log(
        `      and ${result.failures.length - 20} more, in probes.json`,
      );
    }
  }

  await client?.close();

  fs.mkdirSync(AUDIT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(AUDIT_DIR, "probes.json"),
    JSON.stringify(results, null, 2),
    { mode: 0o600 },
  );
  if (Object.values(results).some(({ failures }) => failures.length > 0)) {
    process.exitCode = 1;
  }
};

main().catch((error: unknown) => {
  console.error(`[security:audit:probe] ${String(error)}`);
  process.exitCode = 1;
});
