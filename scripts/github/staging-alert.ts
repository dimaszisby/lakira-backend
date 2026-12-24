/**
 * staging-alert.ts — turn the daily staging check's result into one GitHub issue.
 *
 * Usage (`.github/workflows/staging-check.yml` runs it after the check):
 *   npx tsx scripts/github/staging-alert.ts --result failure            # dry run: print the plan
 *   npx tsx scripts/github/staging-alert.ts --result failure --apply    # open or close the issue
 *   ... --drill                                                         # the failure was on purpose
 *
 * A failed check opens an issue unless one is open; a passing check closes it (#478,
 * ADR-0135). Needs the GitHub CLI with `issues: write`, and the `GITHUB_*` variables
 * GitHub Actions sets. It is given no staging credential.
 */

import { execFileSync } from "node:child_process";
import path from "node:path";

export const ALERT_TITLE = "Staging is not working";
export const DRILL_TITLE = `${ALERT_TITLE} (drill)`;

/**
 * Ranked to come first in "what's next" (`.claude/rules/workflow.md`): tier 2 is a P1 or
 * P2 owed to the frontend, which is built and tested against staging.
 */
export const ALERT_LABELS = ["type:bug", "tier:2", "sev:P1", "state:ready"];

/** Who opens the issue when a workflow does. */
const BOT = "github-actions[bot]";

export type OpenIssue = {
  number: number;
  title: string;
  author: string;
  isPullRequest: boolean;
};

export type AlertPlan = { open: string | null; close: number[] };

/**
 * What to do, given the open issues. Only the workflow's own count: the repository is
 * public, so an issue anyone else opens under the same title must not silence the alert.
 * An open drill does not either, so a drill has a title of its own.
 */
export const planStagingAlert = (
  { passed, drill }: { passed: boolean; drill: boolean },
  openIssues: OpenIssue[],
): AlertPlan => {
  const own = openIssues.filter(
    (issue) =>
      issue.author === BOT &&
      !issue.isPullRequest &&
      [ALERT_TITLE, DRILL_TITLE].includes(issue.title),
  );
  if (passed) return { open: null, close: own.map((issue) => issue.number) };

  const title = drill ? DRILL_TITLE : ALERT_TITLE;
  const isOpen = own.some((issue) => issue.title === title);
  return { open: isOpen ? null : title, close: [] };
};

export const alertBody = ({
  drill,
  repoUrl,
  runUrl,
}: {
  drill: boolean;
  repoUrl: string;
  runUrl: string;
}): string =>
  [
    ...(drill
      ? ["**This is a drill.** The check was made to fail on purpose.", ""]
      : []),
    `The daily staging check failed: ${runUrl}`,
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
    throw new Error("--result needs the check's result, such as success");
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

  // Anything but success is a check that did not pass, a timed-out one included.
  const plan = planStagingAlert(
    { passed: result === "success", drill },
    openIssues,
  );
  if (plan.open) print(`open   ${plan.open}`);
  for (const number of plan.close) print(`close  #${number}`);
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
      ALERT_LABELS.join(","),
      "--body",
      alertBody({ drill, repoUrl, runUrl }),
    ]);
  }
  for (const number of plan.close) {
    gh([
      "issue",
      "close",
      String(number),
      "--repo",
      repo,
      "--comment",
      `Staging works again: the check passed in ${runUrl}`,
    ]);
  }
};

// Run only as the entry point, so the unit test can import the plan.
if (process.argv[1]?.endsWith(path.join("github", "staging-alert.ts"))) {
  main(process.argv.slice(2));
}
