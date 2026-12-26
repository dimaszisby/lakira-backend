// Did `npm audit` scan? (#506) It prints JSON either way, and exits 1 for a finding as well as
// for an error, so only the answer itself tells. The delta check once read an error as "no
// findings", and every check that depends on it passed. Pure, so a unit test can run it on any
// answer; security-delta-check.mjs runs npm.

const isObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * @param {unknown} answer what `npm audit --json` printed, parsed
 * @returns {string | null} why it is not a scan, or null when it is one
 */
export const whyNotAScan = (answer) => {
  if (!isObject(answer)) return "npm printed no JSON object";
  if ("error" in answer) {
    const { summary, code } = answer.error ?? {};
    return answer.message || summary || code || "npm reported an error";
  }
  if (!isObject(answer.metadata)) return "npm's answer has no `metadata`";
  if (!isObject(answer.vulnerabilities)) {
    return "npm's answer has no `vulnerabilities`";
  }
  return null;
};

/**
 * npm does not retry the audit request itself, so without this one lost connection would fail
 * the whole pipeline.
 *
 * @param {{ ask: () => unknown, wait: () => Promise<void>, tries?: number }} input
 * @returns {Promise<{ answer: unknown, failure: string | null }>} the first scan, or the last
 *   answer with the reason it is not one
 */
export const scanWithRetries = async ({ ask, wait, tries = 3 }) => {
  for (let attempt = 1; ; attempt += 1) {
    const answer = ask();
    const failure = whyNotAScan(answer);
    if (failure === null || attempt >= tries) return { answer, failure };
    await wait();
  }
};
