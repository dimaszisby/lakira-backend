/**
 * staging-alert.ts — turn the outcome of the daily test of staging into a GitHub issue.
 *
 * Usage (`.github/workflows/staging-check.yml` runs it after the check):
 *   npx tsx scripts/github/staging-alert.ts --result failure            # dry run: print the plan
 *   npx tsx scripts/github/staging-alert.ts --result failure --apply    # open or close the issue
 *   ... --drill                                                         # the failure was on purpose
 *
 * `--result` is what GitHub says of the smoke step: `failure` is a staging that is not
 * working, `skipped` and `cancelled` a check that ended before it could tell. Each has an
 * issue of its own, opened unless it is open; a passing check closes them (#478, #551,
 * ADR-0135). Needs the GitHub CLI with `issues: write`, and the `GITHUB_*` variables
 * GitHub Actions sets. It is given no staging credential.
 */

import { execFileSync } from "node:child_process";
import path from "node:path";

export const ALERT_TITLE = "Staging is not working";
export const DRILL_TITLE = `${ALERT_TITLE} (drill)` as const;
export const NOT_RUN_TITLE = "The daily staging check could not run";

type AlertTitle =
  | typeof ALERT_TITLE
  | typeof DRILL_TITLE
  | typeof NOT_RUN_TITLE;

/**
 * An outage is ranked to come first in "what's next" (`.claude/rules/workflow.md`): tier 2
 * is a P1 or P2 owed to the frontend, which is built and tested against staging. A check
 * that could not run is a P2: nobody is watching staging, which may well be fine.
 */
const OUTAGE_LABELS = ["type:bug", "tier:2", "sev:P1", "state:ready"];
export const LABELS: Record<AlertTitle, string[]> = {
  [ALERT_TITLE]: OUTAGE_LABELS,
  [DRILL_TITLE]: OUTAGE_LABELS,
  [NOT_RUN_TITLE]: ["type:bug", "tier:4", "sev:P2", "state:ready"],
};

/** Who opens the issue when a workflow does. */
const BOT = "github-actions[bot]";

export type OpenIssue = {
  number: number;
  title: string;
  author: string;
  isPullRequest: boolean;
};

/** What the check found out about staging: `not run` is nothing at all. */
export type Outcome = "passed" | "failed" | "not run";

/** GitHub's words for how a step ended. */
const OUTCOMES: Record<string, Outcome> = {
  success: "passed",
  failure: "failed",
  skipped: "not run",
  cancelled: "not run",
};

export type AlertPlan = { open: AlertTitle | null; close: OpenIssue[] };

/**
 * What to do, given the open issues. Only the workflow's own count: the repository is
 * public, so an issue anyone else opens under the same title must not silence the alert.
 * An open drill does not either, so a drill has a title of its own, and a staging that
 * fails during a drill is a real failure.
 */
export const planStagingAlert = (
  { outcome, drill }: { outcome: Outcome; drill: boolean },
  openIssues: OpenIssue[],
): AlertPlan => {
  const own = (...titles: AlertTitle[]) =>
    openIssues.filter(
      (issue) =>
        issue.author === BOT &&
        !issue.isPullRequest &&
        (titles as string[]).includes(issue.title),
    );
  const unlessOpen = (title: AlertTitle) => (own(title).length ? null : title);

  // It says nothing about staging, so an open outage stays open.
  if (outcome === "not run") {
    return { open: unlessOpen(NOT_RUN_TITLE), close: [] };
  }
  if (outcome === "passed" && !drill) {
    return { open: null, close: own(ALERT_TITLE, DRILL_TITLE, NOT_RUN_TITLE) };
  }
  return {
    open: unlessOpen(outcome === "failed" ? ALERT_TITLE : DRILL_TITLE),
    close: own(NOT_RUN_TITLE),
  };
};

const INTRO: Record<AlertTitle, (runUrl: string) => string[]> = {
  [ALERT_TITLE]: (runUrl) => [`The daily staging check failed: ${runUrl}`],
  [DRILL_TITLE]: (runUrl) => [
    "**This is a drill.** The check was made to fail on purpose.",
    "",
    `The daily staging check failed: ${runUrl}`,
  ],
  [NOT_RUN_TITLE]: (runUrl) => [
    `The daily staging check ended before it had tested staging: ${runUrl}`,
    "",
    "Staging may be fine. Nobody is watching it until a check runs again.",
  ],
};

export const alertBody = ({
  title,
  repoUrl,
  runUrl,
}: {
  title: AlertTitle;
  repoUrl: string;
  runUrl: string;
}): string =>
  [
    ...INTRO[title](runUrl),
    "",
    "The run's log names the step that failed. " +
      `[When staging stops working](${repoUrl}/blob/HEAD/docs/reference/environments.md#52-when-staging-stops-working) ` +
      "says what each failure means and how to recover.",
    "",
    "The next check that passes closes this issue. To run one now:",
    "",
    "```bash",
    "gh workflow run staging-check.yml",
    "```",
  ].join("\n");

const print = (line: string) => process.stdout.write(`${line}\n`);

const gh = (args: string[]) => execFileSync("gh", args, { encoding: "utf8" });

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; GitHub Actions sets it`);
  return value;
};

/** GitHub's REST answer. Its issues endpoint lists pull requests too. */
type RestIssue = {
  number: number;
  title: string;
  user: { login: string } | null;
  pull_request?: unknown;
};

const main = (argv: string[]) => {
  const apply = argv.includes("--apply");
  const drill = argv.includes("--drill");
  const resultIndex = argv.indexOf("--result");
  const result = resultIndex === -1 ? "" : argv[resultIndex + 1];
  if (!result || result.startsWith("--")) {
    throw new Error("--result needs the smoke step's outcome, such as success");
  }
  const outcome = OUTCOMES[result];
  if (!outcome) {
    throw new Error(`--result is none of GitHub's outcomes: ${result}`);
  }

  const repo = required("GITHUB_REPOSITORY");
  const repoUrl = `${required("GITHUB_SERVER_URL")}/${repo}`;
  const runUrl = `${repoUrl}/actions/runs/${required("GITHUB_RUN_ID")}`;

  // The list endpoint, not `gh issue list --app`: that one searches, and a search can
  // miss an issue opened a moment ago.
  const openIssues = (
    JSON.parse(
      gh([
        "api",
        `repos/${repo}/issues?state=open&creator=${encodeURIComponent(BOT)}&per_page=100`,
      ]),
    ) as RestIssue[]
  ).map((issue) => ({
    number: issue.number,
    title: issue.title,
    author: issue.user?.login ?? "",
    isPullRequest: issue.pull_request !== undefined,
  }));

  const plan = planStagingAlert({ outcome, drill }, openIssues);
  if (plan.open) print(`open   ${plan.open}`);
  for (const { number } of plan.close) print(`close  #${number}`);
  if (!plan.open && plan.close.length === 0) print("Nothing to do.");

  if (!apply) {
    print("Dry run: nothing was written. Pass --apply to write.");
    return;
  }

  if (plan.open) {
    gh([
      "issue",
      "create",
      "--repo",
      repo,
      "--title",
      plan.open,
      "--label",
      LABELS[plan.open].join(","),
      "--body",
      alertBody({ title: plan.open, repoUrl, runUrl }),
    ]);
  }
  for (const { number, title } of plan.close) {
    gh([
      "issue",
      "close",
      String(number),
      "--repo",
      repo,
      "--comment",
      title === NOT_RUN_TITLE
        ? `The check ran again: ${runUrl}`
        : `Staging works again: the check passed in ${runUrl}`,
    ]);
  }
};

// Run only as the entry point, so the unit test can import the plan.
if (process.argv[1]?.endsWith(path.join("github", "staging-alert.ts"))) {
  main(process.argv.slice(2));
}
