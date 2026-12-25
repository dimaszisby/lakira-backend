import { describe, it, expect } from "@jest/globals";
import { clientAddress, clientIpKey, logClient } from "@/utils/client-ip.js";

// #317 Y3 (kit security-p3-2026-11-14 D-02): a log line names a client as the
// limiters key it, in a field. The keying itself is tested beside the limiters
// (`rate-limiter.test.ts`); this pins the field.
describe("logClient", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["2001:db8:0:0:1:2:3:4", "2001:db8:0:0::/64"],
    [undefined, "anonymous"],
    [null, "anonymous"],
  ])("names %s as %s", (ip, client) => {
    expect(logClient(ip)).toEqual({ client });
    expect(logClient(ip).client).toBe(clientIpKey(ip ?? undefined));
  });
});

// Review L1: `req.ip` is a forwarded entry taken as sent. Text that is not an
// address never reaches the log.
describe("logClient on what is not an address", () => {
  it.each([
    ["x".repeat(500)],
    ["1.2.3.4:5678"],
    ["[2001:db8::1]"],
    ["someone@example.com"],
  ])("names %s as [unparsed]", (ip) => {
    expect(logClient(ip)).toEqual({ client: "[unparsed]" });
  });

  it("strips a zone id before judging", () => {
    expect(logClient("fe80::1%eth0")).toEqual({ client: "fe80:0:0:0::/64" });
  });
});

// #435: what a session stores, in a column of 45 characters.
describe("clientAddress", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["2001:db8::7", "2001:db8::7"],
    [
      "0000:0000:0000:0000:0000:ffff:255.255.255.255",
      "0000:0000:0000:0000:0000:ffff:255.255.255.255",
    ],
    [`fe80::1%${"z".repeat(60)}`, "fe80::1"],
    ["1.2.3.4:5678", null],
    ["not an address", null],
    ["", null],
    [undefined, null],
    [null, null],
  ])("reads %p as %p", (ip, address) => {
    expect(clientAddress(ip)).toBe(address);
  });
});
