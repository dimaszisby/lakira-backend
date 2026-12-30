import { describe, expect, it } from "@jest/globals";
import net from "node:net";
import { freePort, isFree, PORTS } from "../../helpers/free-port.js";
import { LOOPBACK } from "../../helpers/request.js";

/**
 * #553. The telemetry test asked the system for a port free on loopback and gave it to the API,
 * which listens on every address. macOS holds many ports on an address of its own, so the API was
 * given a taken one in about 1 run in 10.
 */
// A port held here is free on loopback, and refused to a server on every address.
const NOT_SEEN_ON_LOOPBACK = process.platform === "linux" ? "127.0.0.2" : "::";

/** Another program's server. Its port was free on every address first, so only this holds it. */
const holdOn = async (host: string) => {
  const port = await freePort();
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });
  return {
    port,
    release: () => new Promise((resolve) => server.close(resolve)),
  };
};

describe("a free port for a process that listens on every address (#553)", () => {
  it.each([
    ["loopback", LOOPBACK],
    ["an address that loopback does not show", NOT_SEEN_ON_LOOPBACK],
  ])("passes over a port held on %s", async (_name, host) => {
    const held = await holdOn(host);
    try {
      expect(await isFree(held.port)).toBe(false);
    } finally {
      await held.release();
    }
    expect(await isFree(held.port)).toBe(true);
  });

  it("takes the next port when the first is held", async () => {
    const held = await holdOn(LOOPBACK);
    try {
      const next = await freePort();
      const offered = [held.port, next];
      expect(await freePort(() => offered.shift()!)).toBe(next);
    } finally {
      await held.release();
    }
  });

  it("says so when every port it tries is held", async () => {
    const held = await holdOn(LOOPBACK);
    try {
      await expect(freePort(() => held.port)).rejects.toThrow(/no free port/i);
    } finally {
      await held.release();
    }
  });

  it("stays below the ports that the system gives out itself: from 32768 on Linux, 49152 on macOS", async () => {
    expect(PORTS.from).toBeGreaterThan(1024);
    expect(PORTS.to).toBeLessThan(32_768);

    const ports = await Promise.all(
      Array.from({ length: 50 }, () => freePort()),
    );
    for (const port of ports) {
      expect(port).toBeGreaterThanOrEqual(PORTS.from);
      expect(port).toBeLessThanOrEqual(PORTS.to);
    }
    // Two runs at once don't meet on the same one.
    expect(new Set(ports).size).toBeGreaterThan(40);
  });
});
