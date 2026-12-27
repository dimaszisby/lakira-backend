import fs from "node:fs";
import path from "node:path";

const mockRoot = path.resolve(__dirname, "../../..");
// It is ESM JavaScript, which Jest does not load. The file it names is the package's.
jest.mock("../../../scripts/openapi-spec-path.js", () => {
  const { name } = JSON.parse(
    fs.readFileSync(path.join(mockRoot, "package.json"), "utf8"),
  ) as { name: string };
  return {
    OPENAPI_SPEC_FILE: path.join(
      mockRoot,
      `docs/reference/api/${name}-openapi.json`,
    ),
  };
});

import { operations } from "../../../scripts/security/probes/operations.js";
import { ALLOWED } from "../../../scripts/security/probes/roles.js";

// The probes run by hand, so a route they do not know stops the next audit: #514 added
// two, and nothing said so (#464).
describe("the security probes know every route", () => {
  it("have a seeded id for each path", () => {
    expect(() => operations()).not.toThrow();
  });

  it("say who may call each route that has a role rule", () => {
    const ruled = operations().filter(
      ({ signedIn, statuses }) => signedIn && statuses.includes("403"),
    );

    expect(Object.keys(ALLOWED).sort()).toEqual(
      ruled.map(({ label }) => label).sort(),
    );
  });
});
