import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import type { OpenIssue, Outcome } from "../../scripts/github/staging-alert.js";
import {
  ALERT_TITLE,
  DRILL_TITLE,
  LABELS,
  NOT_RUN_TITLE,
  alertBody,
  planStagingAlert,
} from "../../scripts/github/staging-alert.js";

/**
 * What the daily staging check does with its result (#478, ADR-0135): one open issue
 * while staging fails, none while it passes, and one of its own when the check could not
 * test staging at all (#551). The plan is tested as a function, and the
 * script itself against a stand-in `gh`, so nothing here reaches GitHub.
 */
const ROOT = path.resolve(__dirname, "../..");

const issue = (over: Partial<OpenIssue> = {}): OpenIssue => ({
  number: 12,
  title: ALERT_TITLE,
  author: "github-actions[bot]",
  isPullRequest: false,
  ...over,
});

const drillIssue = issue({ number: 13, title: DRILL_TITLE });
const notRunIssue = issue({ number: 14, title: NOT_RUN_TITLE });

const plan = (outcome: Outcome, open: OpenIssue[] = [], drill = false) => {
  const { open: title, close } = planStagingAlert({ outcome, drill }, open);
  return { open: title, close: close.map(({ number }) => number) };
};

describe("planStagingAlert", () => {
  it("opens an issue when staging fails the test and none is open", () => {
    expect(plan("failed")).toEqual({ open: ALERT_TITLE, close: [] });
  });

  it("opens no second issue while one is open", () => {
    expect(plan("failed", [issue()])).toEqual({ open: null, close: [] });
  });

  it("closes the open issue when the check passes", () => {
    expect(plan("passed", [issue()])).toEqual({ open: null, close: [12] });
  });

  it("does nothing when the check passes and none is open", () => {
    expect(plan("passed")).toEqual({ open: null, close: [] });
  });

  it("opens a drill under its own title, and a passing check closes every one", () => {
    expect(plan("passed", [], true)).toEqual({ open: DRILL_TITLE, close: [] });
    expect(plan("passed", [drillIssue], true)).toEqual({
      open: null,
      close: [],
    });
    expect(plan("passed", [issue(), drillIssue, notRunIssue])).toEqual({
      open: null,
      close: [12, 13, 14],
    });
  });

  // An open drill must not hide the real thing, and neither must a drill's own run.
  it("opens the real issue when staging fails, drill or not", () => {
    expect(plan("failed", [drillIssue])).toEqual({
      open: ALERT_TITLE,
      close: [],
    });
    expect(plan("failed", [], true)).toEqual({ open: ALERT_TITLE, close: [] });
  });

  // #551 L60: a failed install opened "Staging is not working".
  describe("when the check could not test staging", () => {
    it.each([false, true])(
      "says so, and not that it is down (drill: %s)",
      (drill) => {
        expect(plan("not run", [], drill)).toEqual({
          open: NOT_RUN_TITLE,
          close: [],
        });
        expect(plan("not run", [notRunIssue], drill)).toEqual({
          open: null,
          close: [],
        });
      },
    );

    it("leaves an open outage open: it learned nothing about it", () => {
      expect(plan("not run", [issue()])).toEqual({
        open: NOT_RUN_TITLE,
        close: [],
      });
    });

    it("is closed by a check that ran, whatever that found", () => {
      expect(plan("failed", [notRunIssue])).toEqual({
        open: ALERT_TITLE,
        close: [14],
      });
      expect(plan("passed", [notRunIssue], true)).toEqual({
        open: DRILL_TITLE,
        close: [14],
      });
    });
  });

  // The repository is public: anyone can open an issue with the alert's title. It must
  // neither silence the alert nor be closed by it.
  it.each([
    ["someone else's issue", issue({ author: "a-stranger" })],
    ["a pull request", issue({ isPullRequest: true })],
    ["another title", issue({ title: `${ALERT_TITLE} for me` })],
  ])("ignores %s", (_name, other) => {
    expect(plan("failed", [other])).toEqual({ open: ALERT_TITLE, close: [] });
    expect(plan("passed", [other])).toEqual({ open: null, close: [] });
  });

  it("ignores someone else's issue about a check that could not run", () => {
    const other = { ...notRunIssue, author: "a-stranger" };
    expect(plan("not run", [other])).toEqual({
      open: NOT_RUN_TITLE,
      close: [],
    });
  });
});

const TITLES = [ALERT_TITLE, DRILL_TITLE, NOT_RUN_TITLE] as const;

describe.each(TITLES)("the issue %j", (title) => {
  const body = alertBody({
    title,
    repoUrl: "https://github.com/acme/api",
    runUrl: "https://github.com/acme/api/actions/runs/7",
  });

  it("carries labels that exist, and is ranked as work that is ready", () => {
    const names = (
      JSON.parse(
        fs.readFileSync(path.join(ROOT, ".github/labels.json"), "utf-8"),
      ) as { name: string }[]
    ).map((label) => label.name);

    expect(names).toEqual(expect.arrayContaining([...LABELS[title]]));
    expect(LABELS[title]).toContain("state:ready");
  });

  it("links the run", () => {
    expect(body).toContain("https://github.com/acme/api/actions/runs/7");
  });

  // GitHub builds a heading's anchor from its text; a renamed heading breaks the link.
  it("links a section environments.md has", () => {
    const [, file, anchor] =
      /https:\/\/github\.com\/acme\/api\/blob\/HEAD\/([^#)]+)#([a-z0-9-]+)/.exec(
        body,
      ) ?? [];
    expect(file).toBe("docs/reference/environments.md");
    const anchors = fs
      .readFileSync(path.join(ROOT, file), "utf-8")
      .split("\n")
      .filter((line) => /^#{2,4} /.test(line))
      .map((line) =>
        line
          .replace(/^#+ /, "")
          .toLowerCase()
          .replace(/[^a-z0-9 -]/g, "")
          .replace(/ /g, "-"),
      );
    expect(anchors).toContain(anchor);
  });
});

describe("what tells the issues apart", () => {
  const bodyOf = (title: (typeof TITLES)[number]) =>
    alertBody({ title, repoUrl: "https://x", runUrl: "https://x/7" });

  it("says when it is a drill", () => {
    expect(bodyOf(DRILL_TITLE)).toMatch(/^\*\*This is a drill\.\*\*/);
    expect(bodyOf(ALERT_TITLE)).not.toMatch(/drill/i);
    expect(bodyOf(NOT_RUN_TITLE)).not.toMatch(/drill/i);
  });

  it("says that a check that could not run found nothing out about staging", () => {
    expect(bodyOf(NOT_RUN_TITLE)).toContain("before it had tested staging");
    expect(bodyOf(ALERT_TITLE)).not.toContain("before it had tested staging");
  });

  it("ranks an outage above a check that could not run", () => {
    expect(LABELS[ALERT_TITLE]).toEqual(
      expect.arrayContaining(["tier:2", "sev:P1"]),
    );
    expect(LABELS[NOT_RUN_TITLE]).toEqual(
      expect.arrayContaining(["tier:4", "sev:P2"]),
    );
  });
});

describe("staging-alert.ts, run as the workflow runs it", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "staging-alert-"));
    // Records each call, one JSON array a line, and answers the list with issues.json.
    fs.writeFileSync(
      path.join(dir, "gh"),
      `#!${process.execPath}
const fs = require("fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(dir, "calls"))}, JSON.stringify(args) + "\\n");
if (args[0] === "api") process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(dir, "issues.json"))}));
`,
      { mode: 0o755 },
    );
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (openIssues: unknown[], ...args: string[]) => {
    fs.writeFileSync(path.join(dir, "issues.json"), JSON.stringify(openIssues));
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/github/staging-alert.ts", ...args],
      {
        cwd: ROOT,
        encoding: "utf-8",
        env: {
          // The stand-in alone, so the real gh cannot be reached.
          PATH: dir,
          GITHUB_SERVER_URL: "https://github.com",
          GITHUB_REPOSITORY: "acme/api",
          GITHUB_RUN_ID: "7",
        },
      },
    );
    const calls = fs.existsSync(path.join(dir, "calls"))
      ? fs
          .readFileSync(path.join(dir, "calls"), "utf-8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as string[])
      : [];
    return { ...result, calls };
  };

  // The shape GitHub's REST API answers with.
  const fromGitHub = {
    number: 12,
    title: ALERT_TITLE,
    user: { login: "github-actions[bot]" },
  };
  const LIST = [
    "api",
    "repos/acme/api/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100",
  ];

  it("opens the issue, with its labels, in this repository", () => {
    const { status, calls } = run([], "--result", "failure", "--apply");

    expect(status).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(LIST);
    expect(calls[1].slice(0, 6)).toEqual([
      "issue",
      "create",
      "--repo",
      "acme/api",
      "--title",
      ALERT_TITLE,
    ]);
    expect(calls[1][calls[1].indexOf("--label") + 1]).toBe(
      LABELS[ALERT_TITLE].join(","),
    );
    expect(calls[1][calls[1].indexOf("--body") + 1]).toContain(
      "https://github.com/acme/api/actions/runs/7",
    );
  });

  it("closes it with a comment that links the passing run", () => {
    const { status, calls } = run(
      [fromGitHub],
      "--result",
      "success",
      "--apply",
    );

    expect(status).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[1].slice(0, 5)).toEqual([
      "issue",
      "close",
      "12",
      "--repo",
      "acme/api",
    ]);
    expect(calls[1][calls[1].indexOf("--comment") + 1]).toContain(
      "https://github.com/acme/api/actions/runs/7",
    );
  });

  it("writes nothing without --apply", () => {
    const { status, calls, stdout } = run([], "--result", "failure");

    expect(status).toBe(0);
    expect(calls).toEqual([LIST]);
    expect(stdout).toContain("Dry run");
  });

  // What GitHub answers for a step that an earlier failure kept from running, and for one
  // that was stopped.
  it.each(["skipped", "cancelled"])(
    "reads %s as a check that could not run",
    (result) => {
      const { status, calls } = run(
        [fromGitHub],
        "--result",
        result,
        "--apply",
      );

      expect(status).toBe(0);
      expect(calls).toHaveLength(2);
      expect(calls[1].slice(0, 2)).toEqual(["issue", "create"]);
      expect(calls[1][calls[1].indexOf("--title") + 1]).toBe(NOT_RUN_TITLE);
      expect(calls[1][calls[1].indexOf("--label") + 1]).toBe(
        LABELS[NOT_RUN_TITLE].join(","),
      );
    },
  );

  it("does not say that staging works again when only the check does", () => {
    const { calls } = run(
      [{ ...fromGitHub, number: 14, title: NOT_RUN_TITLE }],
      "--result",
      "failure",
      "--apply",
    );

    expect(calls[1][calls[1].indexOf("--title") + 1]).toBe(ALERT_TITLE);
    expect(calls[2].slice(0, 3)).toEqual(["issue", "close", "14"]);
    const comment = calls[2][calls[2].indexOf("--comment") + 1];
    expect(comment).toContain("The check ran again");
    expect(comment).not.toContain("Staging works");
  });

  it("refuses to guess a result it was not given", () => {
    for (const args of [
      ["--apply"],
      ["--result", "", "--apply"],
      ["--result", "sucess", "--apply"],
    ]) {
      const { status, calls, stderr } = run([], ...args);
      expect(status).not.toBe(0);
      expect(calls).toEqual([]);
      expect(stderr).toContain("--result");
    }
  });
});
