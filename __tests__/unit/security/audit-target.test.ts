import { describe, expect, it } from "@jest/globals";
import {
  requireAuditDatabase,
  requireLocalHost,
  requireLocalUrl,
} from "../../../scripts/security/audit-target.js";

/**
 * The security audit's seed creates a database and its probes write to one, so
 * neither may be pointed at a server that is not this machine (#349).
 */
describe("the address an audit may be pointed at", () => {
  it.each(["127.0.0.1", "127.8.9.1", "localhost", "LOCALHOST", "::1", "[::1]"])(
    "takes %s",
    (host) => {
      expect(() => requireLocalHost("DB_HOST", host)).not.toThrow();
    },
  );

  it.each([
    "db.example.com",
    "10.0.0.5",
    "192.168.1.10",
    "169.254.169.254",
    "0.0.0.0",
    "::",
    "128.0.0.1",
    "localhost.example.com",
    "127.0.0.1.example.com",
    "127.0.0.1x",
    "127.1",
    "2130706433",
    "",
  ])("refuses %p", (host) => {
    expect(() => requireLocalHost("DB_HOST", host)).toThrow(
      "DB_HOST must be this machine",
    );
  });

  it("refuses a host that is not set", () => {
    expect(() => requireLocalHost("DB_HOST", undefined)).toThrow("DB_HOST");
  });

  it.each([
    "http://127.0.0.1:5055",
    "http://localhost:5055/",
    "http://[::1]:1",
  ])("takes the URL %s", (url) => {
    expect(requireLocalUrl(url).origin).toBe(new URL(url).origin);
  });

  it.each([
    "https://api.example.com",
    "http://10.0.0.5:5000",
    // What comes before the @ is a login, not the host.
    "http://localhost@example.com",
    "http://127.0.0.1:5055@example.com/",
    "file:///etc/passwd",
    "127.0.0.1:5055",
    "not a url",
  ])("refuses the URL %s", (url) => {
    expect(() => requireLocalUrl(url)).toThrow();
  });

  it("names no login of a refused URL", () => {
    expect(() => requireLocalUrl("http://me:hunter2@example.com")).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining("hunter2"),
      }),
    );
  });
});

describe("the database an audit may write to", () => {
  it("takes one the seed names", () => {
    expect(() =>
      requireAuditDatabase("security_audit_20261226_101500"),
    ).not.toThrow();
  });

  it.each([
    "app_development",
    "postgres",
    "security_audit",
    "my_security_audit_20261226_101500",
    'security_audit_1"; drop',
    "",
  ])("refuses %p", (name) => {
    expect(() => requireAuditDatabase(name)).toThrow(
      "not a database the audit's seed created",
    );
  });
});
