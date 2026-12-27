import fs from "fs";
import path from "path";

/**
 * ADR-0050 — the production image defaults NODE_ENV to production, so every ADR-0036
 * startup refusal holds even when the deployer sets nothing. This reads the Dockerfile, so
 * it fails in seconds and needs no Docker; `npm run docker:smoke` proves the same thing on
 * the built image (ADR-0055).
 */
const ROOT = path.resolve(__dirname, "../..");
const DOCKERFILE = path.join(ROOT, "Dockerfile");

const bases = (): string[] =>
  fs
    .readFileSync(DOCKERFILE, "utf-8")
    .split("\n")
    .flatMap((line) => line.match(/^FROM\s+(\S+)/i)?.[1] ?? []);

const stages = (): Record<string, string[]> => {
  const result: Record<string, string[]> = {};
  let current: string | null = null;
  for (const raw of fs.readFileSync(DOCKERFILE, "utf-8").split("\n")) {
    const line = raw.trim();
    const from = line.match(/^FROM\s+\S+\s+AS\s+(\S+)/i);
    if (from) {
      current = from[1].toLowerCase();
      result[current] = [];
      continue;
    }
    if (current && line && !line.startsWith("#")) result[current].push(line);
  }
  return result;
};

const setsProductionNodeEnv = (lines: string[]) =>
  lines.some((line) => /^ENV\s+NODE_ENV[=\s]+"?production"?\s*$/i.test(line));

describe("production Dockerfile (ADR-0050)", () => {
  it("has a build stage, a dependencies stage and a runtime stage", () => {
    expect(Object.keys(stages())).toEqual(["build", "dependencies", "runtime"]);
  });

  it("defaults NODE_ENV to production in the runtime stage", () => {
    expect(setsProductionNodeEnv(stages().runtime)).toBe(true);
  });

  it("does not set NODE_ENV in the build stage, where npm ci needs devDependencies", () => {
    expect(stages().build.some((line) => /^ENV\s+NODE_ENV\b/i.test(line))).toBe(
      false,
    );
  });
});

/**
 * #510, ADR-0147, finding SEC-20261226-014. The image was built from a tag that moves, and
 * carried npm, whose own packages held most of the flaws a scan listed.
 */
describe("what the production image is made of (ADR-0147)", () => {
  it("starts every stage from one exact Node release, by digest", () => {
    const [base] = bases();
    expect(new Set(bases())).toEqual(new Set([base]));
    // The exact release, not `24-alpine`: Dependabot can skip a digest whose tag did not change.
    expect(base).toMatch(/^node:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}$/);
    const major = fs.readFileSync(path.join(ROOT, ".nvmrc"), "utf-8").trim();
    expect(base).toMatch(new RegExp(`^node:${major}\\.`));
  });

  it("updates Alpine's packages, and installs none of the app's, in the runtime stage", () => {
    const runtime = stages().runtime.join("\n");
    expect(runtime).toMatch(/\bapk upgrade --no-cache\b/);
    expect(runtime).not.toMatch(/\bnpm (?:ci|install|pkg|run)\b/);
    expect(runtime).toMatch(
      /^COPY --from=dependencies \/app\/node_modules \.\/node_modules$/m,
    );
  });

  // #241, ADR-0149: without the preload the image runs with no traces and no metrics.
  it("starts the server with the telemetry preload", () => {
    expect(stages().runtime!.at(-1)).toBe(
      'CMD ["node", "--import", "./dist/instrument.js", "dist/server.js"]',
    );
  });

  it("removes npm, yarn and corepack from the runtime stage", () => {
    const runtime = stages().runtime.join("\n");
    for (const left of [
      "/usr/local/lib/node_modules",
      "/opt/yarn-*",
      ...["npm", "npx", "yarn", "yarnpkg", "corepack"].map(
        (name) => `/usr/local/bin/${name}`,
      ),
    ]) {
      expect(runtime).toContain(left);
    }
  });
});
