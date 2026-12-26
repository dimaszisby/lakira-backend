// Rules CFG-RATE-LIMIT-001 and CFG-SWAGGER-001 of the security delta (#510): what two settings
// are when nobody sets them. The settings are loaded, not searched as text: a search for
// `.prefault("false")` ran on into the settings after DISABLE_RATE_LIMITING, so it passed
// whatever that default was.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const NAMES = ["DISABLE_RATE_LIMITING", "SWAGGER_REQUIRE_AUTH"];

const READ = `
const { buildEnv } = await import(process.argv[1]);
const env = buildEnv();
process.stdout.write(JSON.stringify(Object.fromEntries(process.argv.slice(2).map((name) => [name, env[name]]))));
`;

/**
 * @param {string} schemaPath the absolute path of the settings to load
 * @returns {{ defaults: Record<string, unknown> } | { failure: string }}
 */
export const readEnvDefaults = (schemaPath) => {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      "--input-type=module",
      "-e",
      READ,
      pathToFileURL(schemaPath).href,
      ...NAMES,
    ],
    {
      // The settings read the .env files of the folder they start in, and this one has none.
      cwd: HERE,
      encoding: "utf8",
      timeout: 30_000,
      // Nothing of the caller's is passed on, so what is read is a default. Development,
      // because staging and production refuse an unsafe value before it can be read.
      env: {
        TSX_TSCONFIG_PATH: path.join(ROOT, "tsconfig.json"),
        NODE_ENV: "development",
        JWT_SECRET: "protects-nothing",
        DATABASE_URL: "postgres://none:none@127.0.0.1/none",
      },
    },
  );
  try {
    if (result.status !== 0) throw new Error();
    const defaults = JSON.parse(result.stdout);
    if (NAMES.some((name) => typeof defaults[name] !== "boolean")) {
      throw new Error();
    }
    return { defaults };
  } catch {
    const reason =
      result.error?.message ??
      result.stderr.match(/^\S*Error\b.*$/m)?.[0] ??
      "it gave no answer";
    return { failure: reason };
  }
};
