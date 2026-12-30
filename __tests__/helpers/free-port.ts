import net from "node:net";
import { LOOPBACK } from "./request.js";

/** Outside the ports the system gives out itself, from 32768 on Linux and 49152 on macOS. */
export const PORTS = { from: 20_000, to: 29_999 };
const TRIES = 100;

const anyPort = (): number =>
  PORTS.from + Math.floor(Math.random() * (PORTS.to - PORTS.from + 1));

const canListen = (port: number, host?: string): Promise<boolean> =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host }, () => server.close(() => resolve(true)));
  });

/** Free on every address, where the app listens, and on loopback, where a test calls it. */
export const isFree = async (port: number): Promise<boolean> =>
  (await canListen(port)) && (await canListen(port, LOOPBACK));

/**
 * A port for a process of its own, which can't be told to take any free one: the app reads `PORT`
 * and listens on every address.
 *
 * Never `listen(0, LOOPBACK)` and its port (#553). That is free on loopback alone, and macOS holds
 * many ports on another address of its own: about 1 in 10 could not be used. A server inside the
 * test still takes port 0, on loopback.
 */
export const freePort = async (pick = anyPort): Promise<number> => {
  for (let i = 0; i < TRIES; i += 1) {
    const port = pick();
    if (await isFree(port)) return port;
  }
  throw new Error(`No free port in ${TRIES} tries`);
};
