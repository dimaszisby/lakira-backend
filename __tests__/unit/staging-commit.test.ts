import { execFileSync, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * #316: a release merges `staging` into `main`, and the merge is a commit staging never
 * ran. `scripts/staging-commit.sh` names the commit it does run, for the production gate.
 */
const SCRIPT = path.resolve(__dirname, "../../scripts/staging-commit.sh");

let root: string;
/** What GitHub holds. */
let remote: string;

// No identity, hook or signing setting of the machine reaches these repositories.
const env = {
  PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
  HOME: "/nonexistent",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.test",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.test",
};

const git = (...args: string[]): string =>
  execFileSync("git", args, { cwd: remote, env, encoding: "utf-8" }).trim();

const commitOn = (branch: string, file: string, text: string): string => {
  git("checkout", "--quiet", branch);
  fs.writeFileSync(path.join(remote, file), text);
  git("add", file);
  git("commit", "--quiet", "-m", `write ${file}`);
  return git("rev-parse", "HEAD");
};

/** Merges one branch into another as GitHub does: always a merge commit. */
const mergeInto = (target: string, source: string): string => {
  git("checkout", "--quiet", target);
  git("merge", "--quiet", "--no-ff", "-m", `${source} to ${target}`, source);
  return git("rev-parse", "HEAD");
};

/** Runs the script in what actions/checkout makes: one commit of main. */
const runOnMain = () => {
  const checkout = fs.mkdtempSync(path.join(root, "checkout-"));
  execFileSync(
    "git",
    ["clone", "--quiet", "--branch=main", "--depth=1", `file://${remote}`, "."],
    { cwd: checkout, env },
  );
  const result = spawnSync("bash", [SCRIPT], {
    cwd: checkout,
    env,
    encoding: "utf-8",
  });
  return {
    status: result.status,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
  };
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "staging-commit-"));
  remote = path.join(root, "remote");
  fs.mkdirSync(remote);
  git("init", "--quiet", "--initial-branch=dev");
  git("commit", "--quiet", "--allow-empty", "-m", "start");
  git("branch", "staging");
  commitOn("dev", "app.txt", "one");
  // Staging's newest commit is a merge too, as it is for real.
  mergeInto("staging", "dev");
  // The restart of #254: main begins at staging's newest commit.
  git("branch", "main", "staging");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("scripts/staging-commit.sh (#316)", () => {
  it("names staging's commit when main was set to it", () => {
    expect(runOnMain()).toEqual({
      status: 0,
      stdout: git("rev-parse", "staging"),
      stderr: "",
    });
  });

  it("names staging's commit after a release, and after the next one", () => {
    const seen: string[] = [];
    for (const text of ["two", "three"]) {
      commitOn("dev", "app.txt", text);
      const staged = mergeInto("staging", "dev");
      const released = mergeInto("main", "staging");
      expect(released).not.toBe(staged);
      expect(runOnMain()).toEqual({ status: 0, stdout: staged, stderr: "" });
      seen.push(staged);
    }
    expect(new Set(seen).size).toBe(2);
  });

  it("refuses when main holds something staging never ran", () => {
    commitOn("main", "only-on-main.txt", "a fix made on main");
    commitOn("dev", "app.txt", "two");
    mergeInto("staging", "dev");
    mergeInto("main", "staging");

    const result = runOnMain();
    expect(result).toMatchObject({ status: 1, stdout: "" });
    expect(result.stderr).toContain("only-on-main.txt");
  });

  it("refuses when staging has moved on since the release", () => {
    commitOn("dev", "app.txt", "two");
    mergeInto("staging", "dev");
    mergeInto("main", "staging");
    commitOn("dev", "newer.txt", "three");
    mergeInto("staging", "dev");

    const result = runOnMain();
    expect(result).toMatchObject({ status: 1, stdout: "" });
    expect(result.stderr).toContain("newer.txt");
  });

  it("fails, and names nothing, when staging cannot be fetched", () => {
    git("checkout", "--quiet", "main");
    git("branch", "--quiet", "-D", "staging");
    const result = runOnMain();
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("refs/heads/staging");
  });
});
