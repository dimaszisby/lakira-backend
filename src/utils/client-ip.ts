import { isIP, isIPv6 } from "node:net";

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
const ipv6Groups = (ip: string): number[] | null => {
  const bare = ip.replace(/%.*$/, "");
  if (!isIPv6(bare)) return null;
  // A dotted IPv4 tail ("64:ff9b::192.0.2.1") is two groups.
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  const hex = tail
    ? bare.slice(0, tail.index) +
      `${((+tail[1] << 8) | +tail[2]).toString(16)}:` +
      ((+tail[3] << 8) | +tail[4]).toString(16)
    : bare;
  const [head, rest] = hex.split("::");
  const left = head ? head.split(":") : [];
  const right = rest ? rest.split(":") : [];
  const zeros =
    rest === undefined ? [] : Array(8 - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].map((group) => parseInt(group, 16));
};

/**
 * The part of a client's address a per-IP limiter counts (ADR-0063). IPv4 is
 * kept whole. An IPv6 client is keyed by its /64, which it can fill with
 * addresses at will. The server listens dual-stack, so an IPv4 client can
 * arrive as `::ffff:a.b.c.d`; that is turned back into IPv4 first, or every
 * IPv4 client would share the all-zero /64.
 */
export const clientIpKey = (ip: string | undefined): string => {
  if (!ip) return "anonymous";
  const groups = ipv6Groups(ip);
  if (!groups) return ip;
  if (
    groups.slice(0, 5).every((group) => group === 0) &&
    groups[5] === 0xffff
  ) {
    return [
      groups[6] >> 8,
      groups[6] & 0xff,
      groups[7] >> 8,
      groups[7] & 0xff,
    ].join(".");
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
};

/**
 * A client's address without an IPv6 zone, or null for what is no address. `req.ip` takes a
 * forwarded entry as sent, unchecked, so with one hop too many trusted it is whatever the
 * client wrote, at any length. At most 45 characters: what `refresh_tokens.ip` holds, where a
 * longer one made a sign-in answer 500 (#435).
 */
export const clientAddress = (ip: string | null | undefined): string | null => {
  const address = ip?.replace(/%.*$/, "") ?? "";
  return isIP(address) ? address : null;
};

/**
 * The one way a log line names a client (#317 Y3, kit
 * security-p3-2026-11-14 D-02): as the limiters key it, in a field, never in
 * the message, and never by its user agent. Message text is not redacted, and
 * the Sentry scrubber already drops the raw address.
 */
export const logClient = (ip: string | null | undefined) => ({
  client:
    ip && clientAddress(ip) === null
      ? // Whatever the client wrote. Never log that text (#317 PR 3 review L1).
        "[unparsed]"
      : clientIpKey(ip ?? undefined),
});
