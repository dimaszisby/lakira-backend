import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * #423 K25: `SCHEMATHESIS_*_ENDPOINTS` added `--include-operation-id` beside the tags. No
 * operation has an id, and Schemathesis 4 joins its include filters with OR, so a run scoped to
 * one operation sent every operation of the default tags.
 */
const spec = {
  paths: {
    "/things": { get: {}, post: {}, parameters: [] },
    "/things/{id}": { get: {} },
    "/invites/accept": { post: {} },
  },
};
const ROOT = path.resolve(__dirname, "../..");
const SCRIPTS = "tests/contract/schemathesis/scripts";

// Plain ESM JavaScript, so it is run as the runners run it: by Node, with no loader.
const select = (endpoints?: string) => {
  const input = {
    spec,
    tags: ["Auth", "Things"],
    excluded: ["POST /invites/accept"],
    endpoints,
  };
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { selectionArgs } from "./${SCRIPTS}/select-operations.js";
       process.stdout.write(JSON.stringify(selectionArgs(${JSON.stringify(input)})));`,
    ],
    { cwd: ROOT, encoding: "utf-8" },
  );
  if (status !== 0) throw new Error(stderr);
  return JSON.parse(stdout) as string[];
};

describe("which operations a contract run covers", () => {
  it.each([undefined, "", "  "])(
    "is the tags, less the exclusions, when none is named (%j)",
    (endpoints) => {
      expect(select(endpoints)).toEqual([
        "--include-tag",
        "Auth",
        "--include-tag",
        "Things",
        "--exclude-name",
        "POST /invites/accept",
      ]);
    },
  );

  it("is the named operations and nothing else", () => {
    expect(select("GET /things, get /things/{id},")).toEqual([
      "--include-name",
      "GET /things",
      "--include-name",
      "GET /things/{id}",
    ]);
  });

  it("can name an operation the default run leaves out", () => {
    expect(select("POST /invites/accept")).toEqual([
      "--include-name",
      "POST /invites/accept",
    ]);
  });

  it.each([
    ["GET /thing", "GET /thing"],
    ["GET /things,DELETE /things", "DELETE /things"],
    ["/things", "/things"],
    ["parameters /things", "PARAMETERS /things"],
    [",", "none was named"],
  ])("stops on %j, which the spec does not have", (endpoints, named) => {
    expect(() => select(endpoints)).toThrow(`Not in it: ${named}.`);
  });

  it.each(["run-local.js", "run-staging.js"])(
    "is chosen by that one function in %s",
    (runner) => {
      const source = fs.readFileSync(path.join(ROOT, SCRIPTS, runner), "utf-8");

      expect(source).toContain("const selection = selectionArgs({");
      expect(source).toContain("...selection");
      expect(source).not.toMatch(/--(include|exclude)-/);
    },
  );
});
