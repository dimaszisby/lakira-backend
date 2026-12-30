import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * The hook that Claude Code runs before each Edit and Write (#516). It compared paths
 * with the main checkout only, so in another worktree, where most work is done, it let
 * every protected file through. The real script runs here against a throwaway
 * repository with a second worktree.
 */
const ROOT = path.resolve(__dirname, "../..");
const HOOK = path.join(ROOT, ".claude/hooks/protect-files.sh");
// A fork's package has another name, and its spec and the hook follow it.
const { name: packageName } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"),
) as { name: string };

const OLD_MIGRATION = "src/migrations/20250101000000-old.cjs";
const NEW_MIGRATION = "src/migrations/20260101000000-new.cjs";

// The whole environment, so no Git setting of the machine or of a caller gets in.
const env = {
  PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
};

let tmp: string;
let main: string;
let worktree: string;
let other: string;

const git = (cwd: string, ...args: string[]): void => {
  const run = spawnSync("git", args, { cwd, env, encoding: "utf-8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
};

const write = (root: string, file: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), "");
};

const newRepository = (root: string): void => {
  write(root, OLD_MIGRATION);
  git(root, "init", "--quiet");
  git(root, "add", OLD_MIGRATION);
  git(
    root,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
    "commit",
    "--quiet",
    "-m",
    "first",
  );
};

type Answer = { decision: "allowed" | "asked" | "blocked"; reason: string };

const ask = (tool: "Edit" | "Write", file: string, project = main): Answer => {
  const run = spawnSync(HOOK, {
    env: { ...env, CLAUDE_PROJECT_DIR: project },
    input: JSON.stringify({ tool_name: tool, tool_input: { file_path: file } }),
    encoding: "utf-8",
  });
  if (run.status === 2) return { decision: "blocked", reason: run.stderr };
  // Any other status is a broken hook, and Claude Code then lets the edit through.
  if (run.status !== 0 || run.stderr !== "") {
    throw new Error(`the hook failed with ${run.status}: ${run.stderr}`);
  }
  if (run.stdout === "") return { decision: "allowed", reason: "" };

  const { hookSpecificOutput: output } = JSON.parse(run.stdout) as {
    hookSpecificOutput: Record<string, string>;
  };
  expect(output.hookEventName).toBe("PreToolUse");
  expect(output.permissionDecision).toBe("ask");
  return { decision: "asked", reason: output.permissionDecisionReason };
};

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "protect-files-"));
  main = path.join(tmp, "app");
  worktree = path.join(tmp, "app-feature");
  other = path.join(tmp, "other");

  newRepository(main);
  git(main, "worktree", "add", "--quiet", "-b", "feature", worktree);
  newRepository(other);
  for (const root of [main, worktree]) write(root, NEW_MIGRATION);
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("the hook that protects files", () => {
  const folders: [string, () => string][] = [
    ["the main checkout", () => main],
    ["another worktree", () => worktree],
  ];

  describe.each(folders)("in %s", (_name, root) => {
    it.each([
      [".claude/settings.json", "settings"],
      [".claude/settings.local.json", "settings"],
      [".env", "environment files"],
      [".env.test", "environment files"],
      [".envrc", "environment files"],
      ["config/staging.env", "environment files"],
      ["config/.env.local", "environment files"],
      [".envs/production", "environment files"],
      ["package-lock.json", "npm install"],
      ["dist/server.js", "npm run build"],
      ["node_modules/a/index.js", "npm"],
      ["coverage/unit/index.html", "coverage"],
      [`docs/reference/api/${packageName}-openapi.json`, "docs:openapi"],
      [OLD_MIGRATION, "new migration"],
    ])("blocks %s for both tools", (file, reason) => {
      for (const tool of ["Edit", "Write"] as const) {
        const answer = ask(tool, path.join(root(), file));

        expect(answer.decision).toBe("blocked");
        expect(answer.reason).toContain(reason);
      }
    });

    it.each([
      ".github/workflows/backend-ci.yml",
      ".github/workflows/new.yaml",
      "docker-compose.yml",
      "docker-compose.test.yaml",
      // #552 L84: the step every CI job installs with, and the guards themselves.
      ".github/actions/install-deps/action.yml",
      ".github/actions/new/run.sh",
      ".claude/hooks/protect-files.sh",
      ".claude/hooks/validate-bash.sh",
    ])("asks before %s, naming it", (file) => {
      for (const tool of ["Edit", "Write"] as const) {
        const answer = ask(tool, path.join(root(), file));

        expect(answer.decision).toBe("asked");
        expect(answer.reason).toContain(file);
      }
    });

    it.each([
      ".env.example",
      ".env.test.example",
      NEW_MIGRATION,
      "src/migrations/20260202000000-not-written-yet.cjs",
      "src/server.ts",
      "docs/dist/notes.md",
      ".github/dependabot.yml",
    ])("allows %s", (file) => {
      for (const tool of ["Edit", "Write"] as const) {
        expect(ask(tool, path.join(root(), file)).decision).toBe("allowed");
      }
    });
  });

  // macOS and Windows open the same file by either spelling (#552).
  it.each([
    [".Claude/Settings.json", "blocked"],
    [".claude/hooks/Protect-Files.sh", "asked"],
    ["Package-Lock.json", "blocked"],
    [".ENV.local", "blocked"],
    [".GitHub/Workflows/ci.YML", "asked"],
  ])("reads %s as the file it is in other capitals", (file, decision) => {
    expect(ask("Edit", path.join(worktree, file)).decision).toBe(decision);
  });

  it("follows a path to where it leads", () => {
    const link = path.join(tmp, "link");
    fs.symlinkSync(worktree, link);
    const workflow = ".github/workflows/ci.yml";

    expect(ask("Edit", `${link}/${workflow}`).decision).toBe("asked");
    expect(ask("Edit", `${main}/src/../${workflow}`).decision).toBe("asked");
    // `new` does not exist, so nothing can say where the path leads.
    expect(ask("Write", `${main}/new/../${workflow}`).decision).toBe("blocked");
  });

  it("protects every worktree when the session runs in one of them", () => {
    for (const root of [main, worktree]) {
      const lockfile = path.join(root, "package-lock.json");

      expect(ask("Edit", lockfile, worktree).decision).toBe("blocked");
    }
  });

  it("blocks only environment files outside this repository", () => {
    for (const root of [other, path.join(tmp, "no-repository")]) {
      const at = (file: string) => ask("Edit", path.join(root, file)).decision;

      expect(at(".github/workflows/ci.yml")).toBe("allowed");
      expect(at("package-lock.json")).toBe("allowed");
      expect(at(OLD_MIGRATION)).toBe("allowed");
      expect(at(".env.local")).toBe("blocked");
      expect(at(".env.example")).toBe("allowed");
    }
  });

  // A template downloaded without its history is no Git repository yet.
  it("compares with the project folder when Git cannot answer", () => {
    const download = path.join(tmp, "download");
    write(download, OLD_MIGRATION);
    const at = (file: string) =>
      ask("Edit", path.join(download, file), download).decision;

    expect(at("package-lock.json")).toBe("blocked");
    expect(at("docker-compose.yml")).toBe("asked");
    expect(at(OLD_MIGRATION)).toBe("blocked");
    expect(at("src/migrations/20260202000000-new.cjs")).toBe("allowed");
    expect(at("src/server.ts")).toBe("allowed");
  });

  it("has nothing to say about a call with no file", () => {
    const run = spawnSync(HOOK, {
      env: { ...env, CLAUDE_PROJECT_DIR: main },
      input: JSON.stringify({ tool_name: "Edit", tool_input: {} }),
      encoding: "utf-8",
    });

    expect([run.status, run.stdout, run.stderr]).toEqual([0, "", ""]);
  });
});
