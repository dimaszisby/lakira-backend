/**
 * The frontend link settings' checks. No logger import: `zodEnv.ts` reads this,
 * and the logger reads the env.
 */

/**
 * True for a URL whose host is this machine: `localhost` or a name under it, an
 * address in 127.0.0.0/8, or `::1`. Such a link in an email opens nothing
 * (credential-changes D-07, D-10).
 */
export const isLoopbackUrl = (value: string): boolean => {
  let hostname: string;
  try {
    hostname = new URL(value).hostname.toLowerCase();
  } catch {
    return false;
  }
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname) ||
    hostname === "[::1]"
  );
};

/**
 * Every setting that names the page an emailed link opens, and what its links are
 * for. Each defaults to a page on this machine. A test compares this with the
 * settings the app reads, so a new one is checked too (#530).
 */
export const EMAILED_LINKS = {
  FRONTEND_VERIFY_URL: "email verification links",
  FRONTEND_RESET_URL: "password reset links",
  FRONTEND_INVITE_URL: "organization invite links",
  FRONTEND_EMAIL_CHANGE_URL: "email-change confirmation links",
} as const;

type EmailedLinkSetting = keyof typeof EMAILED_LINKS;
type EmailedLinkSettings = Record<EmailedLinkSetting, string>;

/** The settings that point at this machine, and what their links are for. */
export const localEmailedLinks = (settings: EmailedLinkSettings) =>
  (Object.keys(EMAILED_LINKS) as EmailedLinkSetting[])
    .filter((name) => isLoopbackUrl(settings[name]))
    .map((name) => ({ name, links: EMAILED_LINKS[name] }));

/**
 * Production refuses a local emailed link at the schema; staging starts, and says
 * so at every start of the server and the worker, naming the variable, never the
 * URL (credential-changes D-07, #530).
 */
export const warnWhenEmailedLinksAreLocal = (
  env: EmailedLinkSettings & { NODE_ENV: string },
  warn: (message: string) => void,
): void => {
  if (env.NODE_ENV !== "staging") return;
  for (const { name, links } of localEmailedLinks(env)) {
    warn(
      `[CONFIG] ${name} points at this machine: ${links} will open nothing.`,
    );
  }
};
