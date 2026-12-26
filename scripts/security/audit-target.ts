/**
 * What the security audit's seed and probes may be pointed at: this machine, and a
 * database the seed created (#349). The seed creates databases, and the probes send
 * writes and deletes as other users.
 */

/** The seed names each database `security_audit_<date>_<time>`, and makes a new one every run. */
const AUDIT_DATABASE = /^security_audit_\d{8}_\d{6}$/;

/** `security_audit_20261226_101500`, from a moment in UTC. */
export const auditDatabaseName = (now: Date): string =>
  `security_audit_${now
    .toISOString()
    .slice(0, 19)
    .replaceAll(/[-:]/g, "")
    .replace("T", "_")}`;

/**
 * Only the spellings that are this machine wherever they are looked up. `127.1` and
 * a decimal address are refused although a resolver would take them.
 */
const isThisMachine = (host: string): boolean => {
  const name = host.toLowerCase().replace(/^\[(.*)\]$/, "$1");
  return (
    name === "localhost" ||
    name === "::1" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name)
  );
};

export const requireLocalHost = (
  setting: string,
  host: string | undefined,
): string => {
  if (!host || !isThisMachine(host)) {
    throw new Error(
      `${setting} must be this machine (localhost, 127.x.x.x or ::1), and is "${host ?? ""}". The security audit runs on a local stack only.`,
    );
  }
  return host;
};

/** The error names the host alone: a URL can carry a login. */
export const requireLocalUrl = (raw: string): URL => {
  const url = URL.canParse(raw) ? new URL(raw) : undefined;
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    throw new Error("The base URL must be an http or https address.");
  }
  requireLocalHost("The base URL's host", url.hostname);
  return url;
};

export const requireAuditDatabase = (name: string): string => {
  if (!AUDIT_DATABASE.test(name)) {
    throw new Error(
      `"${name}" is not a database the audit's seed created. Run npm run security:audit:seed first.`,
    );
  }
  return name;
};
