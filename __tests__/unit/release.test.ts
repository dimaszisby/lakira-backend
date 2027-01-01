import { execFileSync, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import {
  changelogSection,
  nextVersion,
  releaseNotes,
} from "../../scripts/github/release.js";

/**
 * A release is numbered on `dev` and tagged on `main` (#261, ADR-0162). The workflow runs on
 * a push to `main` alone, so a mistake in it would show after a release was merged. Its work
 * is done by `scripts/github/release.ts`, which runs here on real repositories, as the
 * workflow runs it, against a stand-in `gh`. Nothing here reaches GitHub.
 */
const ROOT = path.resolve(__dirname, "../..");
const SCRIPT = path.join(ROOT, "scripts/github/release.ts");
const DEV = "a".repeat(40);

describe("nextVersion", () => {
  it.each([
    ["patch", "0.2.1"],
    ["minor", "0.3.0"],
    ["major", "1.0.0"],
    ["0.4.0", "0.4.0"],
    ["0.10.0", "0.10.0"],
  ])("%s from 0.2.0 is %s", (bump, expected) => {
    expect(nextVersion("0.2.0", bump)).toBe(expected);
  });

  it("refuses a version that is not greater than the current one", () => {
    expect(() => nextVersion("0.2.0", "0.2.0")).toThrow(/greater/);
    expect(() => nextVersion("0.10.0", "0.9.0")).toThrow(/greater/);
  });

  it("refuses anything that is not a bump or x.y.z", () => {
    expect(() => nextVersion("0.2.0", "v0.3.0")).toThrow(/major, minor, patch/);
    expect(() => nextVersion("0.2.0", "0.3")).toThrow(/major, minor, patch/);
    expect(() => nextVersion("0.2", "minor")).toThrow(/x\.y\.z/);
  });
});

describe("changelogSection", () => {
  const section = (subjects: string[]) =>
    changelogSection("0.2.0", "2027-01-15", DEV, subjects);

  it("groups the commits by type, breaking changes first, and leaves out empty groups", () => {
    expect(
      section([
        "fix(auth): keep the session (#2)",
        "chore(release): 0.1.0 (#1)",
        "feat(metric): add a field (#3)",
        "docs: correct a page (#4)",
        "feat(api)!: drop a field (#5)",
        "update readme",
      ]),
    ).toBe(
      [
        "## 0.2.0 - 2027-01-15",
        "",
        `<!-- Lists the commits on dev up to ${DEV}. -->`,
        "",
        "### Breaking changes",
        "",
        "- feat(api)!: drop a field (#5)",
        "",
        "### Features",
        "",
        "- feat(metric): add a field (#3)",
        "",
        "### Fixes",
        "",
        "- fix(auth): keep the session (#2)",
        "",
        "### Other",
        "",
        "- docs: correct a page (#4)",
        "- update readme",
        "",
      ].join("\n"),
    );
  });

  it("refuses a release with nothing in it", () => {
    expect(() => section([])).toThrow(/nothing/);
    expect(() => section(["chore(release): 0.1.0 (#1)"])).toThrow(/nothing/);
  });

  // Only the commit that sets a number is left out, not all work on releases.
  it("keeps a change that is about releases", () => {
    expect(section(["chore(release): print the tag (#6)"])).toContain(
      "- chore(release): print the tag (#6)",
    );
  });

  // GitHub mentions whoever owns the name an `@` stands before.
  it.each([
    ["fix(deps): bump @sentry/node (#7)", "bump `@sentry/node` (#7)"],
    ["fix: drop @utils and @config.", "drop `@utils` and `@config`."],
    ["fix: drop @utils/* (#8)", "drop `@utils/*` (#8)"],
    ["fix: run `npm i @sentry/node`", "run `npm i @sentry/node`"],
    ["fix: send to a@example.test", "send to a@example.test"],
  ])("mentions nobody: %s", (subject, expected) => {
    expect(section([subject])).toContain(expected);
  });
});

describe("releaseNotes", () => {
  const changelog = [
    "# Changelog",
    "",
    "## 0.3.0 - 2027-02-01",
    "",
    `<!-- Lists the commits on dev up to ${DEV}. -->`,
    "",
    "### Fixes",
    "",
    "- fix: one",
    "",
    "## 0.2.0 - 2027-01-15",
    "",
    "- two",
    "",
  ].join("\n");

  it("is what stands under the version's heading, without the note to the script", () => {
    expect(releaseNotes(changelog, "0.3.0")).toBe("### Fixes\n\n- fix: one");
    expect(releaseNotes(changelog, "0.2.0")).toBe("- two");
  });

  it("refuses a version the changelog does not have, or has only the start of", () => {
    expect(() => releaseNotes(changelog, "0.4.0")).toThrow(/no section/);
    expect(() => releaseNotes(changelog, "0.3")).toThrow(/no section/);
  });
});

describe("the repository's own records", () => {
  const read = (file: string) =>
    fs.readFileSync(path.join(ROOT, file), "utf-8");
  const { version } = JSON.parse(read("package.json")) as { version: string };

  // 0.0.0 is a fork that has numbered no release yet.
  it("CHANGELOG.md has a section for package.json's version", () => {
    const sections = read("CHANGELOG.md").match(/^## .*/gm) ?? [];
    if (version === "0.0.0") expect(sections).toEqual([]);
    else expect(releaseNotes(read("CHANGELOG.md"), version)).not.toBe("");
  });

  it("package-lock.json carries the same version", () => {
    const lock = JSON.parse(read("package-lock.json")) as {
      version: string;
      packages: Record<string, { version?: string }>;
    };
    expect([lock.version, lock.packages[""].version]).toEqual([
      version,
      version,
    ]);
  });
});

describe("release.ts, run on a repository", () => {
  let root: string;
  let dev: string;
  let calls: string;

  // No identity, hook or setting of the machine reaches the repository, and the stand-in is
  // found before any real gh.
  const env = (extra: Record<string, string> = {}) => ({
    PATH: [
      path.join(root, "bin"),
      path.dirname(process.execPath),
      "/usr/bin:/bin",
    ].join(":"),
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.test",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.test",
    ...extra,
  });

  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: dev,
      env: env(),
      encoding: "utf-8",
    }).trim();

  const file = (name: string) => fs.readFileSync(path.join(dev, name), "utf-8");

  /** One squash merge into dev, on GitHub: origin/dev moves with it. */
  const merge = (subject: string) => {
    git("add", ".");
    git("commit", "--quiet", "--allow-empty", "-m", subject);
    git("update-ref", "refs/remotes/origin/dev", "HEAD");
    return git("rev-parse", "HEAD");
  };

  // As the workflow does: node itself, with nothing installed.
  const release = (args: string[], extra?: Record<string, string>) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["scripts/github/release.ts", ...args],
      { cwd: dev, env: env(extra), encoding: "utf-8" },
    );
    return { status, stdout, stderr };
  };

  const setVersion = (version: string) => {
    const name = "app";
    const write = (to: string, value: unknown) =>
      fs.writeFileSync(
        path.join(dev, to),
        `${JSON.stringify(value, null, 2)}\n`,
      );
    write("package.json", { name, version, type: "module" });
    write("package-lock.json", {
      name,
      version,
      lockfileVersion: 3,
      requires: true,
      packages: { "": { name, version } },
    });
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "release-"));
    dev = path.join(root, "dev");
    calls = path.join(root, "calls");
    fs.mkdirSync(path.join(dev, "scripts/github"), { recursive: true });
    fs.mkdirSync(path.join(root, "bin"));
    fs.copyFileSync(SCRIPT, path.join(dev, "scripts/github/release.ts"));
    git("init", "--quiet", "--initial-branch=dev");
    setVersion("0.1.0");
    fs.writeFileSync(
      path.join(dev, "CHANGELOG.md"),
      "# Changelog\n\nHow it is made.\n\n## 0.1.0 - 2027-01-02\n\nThe first one.\n",
    );
    merge("feat: everything so far (#1)");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe("prepare", () => {
    it("sets the number in both files and adds the section on top", () => {
      merge("feat: two (#2)");
      const upTo = merge("fix: three (#3)");

      const { status, stdout } = release(["prepare", "minor"]);

      expect(status).toBe(0);
      expect(stdout).toContain("0.1.0 -> 0.2.0");
      expect(JSON.parse(file("package.json"))).toMatchObject({
        version: "0.2.0",
      });
      expect(JSON.parse(file("package-lock.json"))).toMatchObject({
        version: "0.2.0",
        packages: { "": { version: "0.2.0" } },
      });
      expect(
        file("CHANGELOG.md").replace(
          /\d{4}-\d{2}-\d{2}\n\n<!--/,
          "DATE\n\n<!--",
        ),
      ).toBe(
        [
          "# Changelog",
          "",
          "How it is made.",
          "",
          "## 0.2.0 - DATE",
          "",
          `<!-- Lists the commits on dev up to ${upTo}. -->`,
          "",
          "### Features",
          "",
          "- feat: two (#2)",
          "",
          "### Fixes",
          "",
          "- fix: three (#3)",
          "",
          "## 0.1.0 - 2027-01-02",
          "",
          "The first one.",
          "",
        ].join("\n"),
      );
      // It commits and tags nothing: the change goes through a pull request.
      expect(git("rev-parse", "HEAD")).toBe(upTo);
      expect(git("tag")).toBe("");
    });

    const listedIn = (version: string) =>
      releaseNotes(file("CHANGELOG.md"), version)
        .split("\n")
        .filter((line) => line.startsWith("- "));

    it("loses no change: one merged while the release waited is in the next", () => {
      merge("feat: two (#2)");
      expect(release(["prepare", "minor"]).status).toBe(0);
      const prepared = ["package.json", "package-lock.json", "CHANGELOG.md"];
      const contents = prepared.map(file);

      // Merged into dev before the pull request that carries the number.
      git("checkout", "--quiet", "--", ".");
      merge("fix: three (#3)");
      prepared.forEach((name, index) =>
        fs.writeFileSync(path.join(dev, name), contents[index]),
      );
      merge("chore(release): 0.2.0 (#4)");
      merge("fix: five (#5)");

      expect(release(["prepare", "patch"]).status).toBe(0);
      expect(listedIn("0.2.0")).toEqual(["- feat: two (#2)"]);
      expect(listedIn("0.2.1")).toEqual([
        "- fix: five (#5)",
        "- fix: three (#3)",
      ]);
    });

    // The list starts at the last number, whatever reached main since.
    it("loses no change when a release had no number of its own", () => {
      merge("feat: two (#2)");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      merge("fix: three (#3)");

      expect(release(["prepare", "minor"]).status).toBe(0);
      expect(listedIn("0.2.0")).toEqual([
        "- feat: two (#2)",
        "- fix: three (#3)",
      ]);
    });

    // A section written by hand does not say how far it lists.
    it("loses no change when the first section is corrected later", () => {
      merge("feat: two (#2)");
      fs.writeFileSync(
        path.join(dev, "CHANGELOG.md"),
        file("CHANGELOG.md").replace("The first one.", "The first release."),
      );
      merge("docs: correct the changelog (#3)");

      expect(release(["prepare", "minor"]).status).toBe(0);
      expect(listedIn("0.2.0")).toEqual([
        "- feat: two (#2)",
        "- docs: correct the changelog (#3)",
      ]);
    });

    it("starts a fork's list at the commit that made it a fork", () => {
      merge("feat: the template's (#2)");
      setVersion("0.0.0");
      fs.writeFileSync(
        path.join(dev, "CHANGELOG.md"),
        "# Changelog\n\nHow it is made.\n",
      );
      merge("chore: make it ours");
      merge("feat: our first");

      expect(release(["prepare", "minor"]).status).toBe(0);
      expect(listedIn("0.1.0")).toEqual(["- feat: our first"]);
      expect(file("CHANGELOG.md")).toMatch(
        /^# Changelog\n\nHow it is made\.\n\n## 0\.1\.0 - /,
      );
    });

    it.each([
      ["nothing was merged since the last number", ["minor"], /nothing/],
      ["it is given no bump", [], /major, minor, patch/],
    ])("changes no file when %s", (_case, args, message) => {
      const { status, stderr } = release(["prepare", ...args]);

      expect(status).toBe(1);
      expect(stderr).toMatch(message);
      expect(git("status", "--porcelain")).toBe("");
    });

    it("changes no file when it runs on anything but dev as it is on GitHub", () => {
      merge("feat: two (#2)");
      git("commit", "--quiet", "--allow-empty", "-m", "feat: not merged");

      const { status, stderr } = release(["prepare", "minor"]);

      expect(status).toBe(1);
      expect(stderr).toContain("origin/dev");
      expect(git("status", "--porcelain")).toBe("");
    });

    it("refuses a second run on top of the first", () => {
      merge("feat: two (#2)");
      expect(release(["prepare", "minor"]).status).toBe(0);
      const before = git("diff");

      expect(release(["prepare", "minor"]).status).toBe(1);
      expect(git("diff")).toBe(before);
    });
  });

  it("notes prints one version's part", () => {
    expect(release(["notes", "0.1.0"])).toEqual({
      status: 0,
      stdout: "The first one.\n",
      stderr: "",
    });
    expect(release(["notes", "0.9.0"]).status).toBe(1);
  });

  describe("publish", () => {
    type GitHub = {
      /** The tags it has, each on a commit. */
      tags?: Record<string, string>;
      /** The tags that have a release page. */
      pages?: string[];
      /** It refuses to create a release on a commit that is named. */
      refusesTarget?: boolean;
    };

    const COMMIT = "c".repeat(40);
    const publish = (github: GitHub = {}) => {
      // Answers as GitHub does (checked against the real one on 2027-01-02), and records
      // each call, one JSON array a line.
      fs.writeFileSync(
        path.join(root, "bin/gh"),
        `#!${process.execPath}
const args = process.argv.slice(2);
require("fs").appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");
const { tags = {}, pages = [], refusesTarget } = ${JSON.stringify(github)};
const fail = (text) => { process.stderr.write(text + "\\n"); process.exit(1); };
const [command, what, tag] = args;
if (command === "api") {
  const refs = /^repos\\/acme\\/api\\/git\\/matching-refs\\/tags\\/(.+)$/.exec(what);
  const commit = /^repos\\/acme\\/api\\/commits\\/tags\\/(.+)$/.exec(what);
  if (refs) console.log(JSON.stringify(Object.keys(tags).filter((t) => t.startsWith(refs[1])).map((t) => ({ ref: "refs/tags/" + t }))));
  else if (commit && tags[commit[1]]) console.log(JSON.stringify({ sha: tags[commit[1]] }));
  else fail("HTTP 404");
} else if (what === "view") {
  if (!pages.includes(tag)) fail("release not found");
} else if (refusesTarget && args.includes("--target")) fail("HTTP 403: Resource not accessible by integration");
`,
        { mode: 0o755 },
      );
      const result = release(["publish"], {
        GITHUB_REPOSITORY: "acme/api",
        GITHUB_SHA: COMMIT,
      });
      const made = (
        fs.existsSync(calls)
          ? fs.readFileSync(calls, "utf-8").trim().split("\n")
          : []
      )
        .map((line) => JSON.parse(line) as string[])
        .filter((args) => args[1] === "create");
      return { ...result, made };
    };

    const page = (...where: string[]) => [
      "release",
      "create",
      "v0.1.0",
      "--repo",
      "acme/api",
      ...where,
      "--title",
      "v0.1.0",
      "--notes",
      "The first one.",
    ];

    it("tags the pushed commit and makes the page", () => {
      // v0.1.01 stands for a tag that only starts the same.
      const { status, made } = publish({ tags: { "v0.1.01": COMMIT } });

      expect(status).toBe(0);
      expect(made).toEqual([page("--target", COMMIT)]);
    });

    it("makes nothing when the version is released already", () => {
      const { status, stdout, made } = publish({
        tags: { "v0.1.0": DEV },
        pages: ["v0.1.0"],
      });

      expect(status).toBe(0);
      expect(made).toEqual([]);
      expect(stdout).toContain("::notice::v0.1.0");
    });

    it("fails on a tag that has no page and is on another commit", () => {
      const { status, stderr, made } = publish({ tags: { "v0.1.0": DEV } });

      expect(status).toBe(1);
      expect(made).toEqual([]);
      expect(stderr).toContain(DEV);
      expect(stderr).toContain("git push origin --delete v0.1.0");
    });

    // GitHub lets no workflow tag a commit whose workflow files differ from the default
    // branch's (ADR-0162).
    it("says how to go on when GitHub refuses the tag", () => {
      const { status, stderr } = publish({ refusesTarget: true });

      expect(status).toBe(1);
      expect(stderr).toContain(`git push origin ${COMMIT}:refs/tags/v0.1.0`);
    });

    it("makes the page for a tag that was pushed to this commit by hand", () => {
      const { status, made } = publish({
        tags: { "v0.1.0": COMMIT },
        refusesTarget: true,
      });

      expect(status).toBe(0);
      expect(made).toEqual([page("--verify-tag")]);
    });

    it("makes nothing for a fork that has numbered no release yet", () => {
      setVersion("0.0.0");
      const { status, made } = publish();

      expect(status).toBe(0);
      expect(made).toEqual([]);
    });

    it("fails before it makes anything when the changelog lacks the version", () => {
      setVersion("0.2.0");
      const { status, stderr, made } = publish();

      expect(status).toBe(1);
      expect(stderr).toContain("no section for 0.2.0");
      expect(made).toEqual([]);
    });
  });
});
