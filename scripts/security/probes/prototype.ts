import type { Answer, AuditClient, ProbeResult } from "./client.js";
import { operations, requestFor } from "./operations.js";

/**
 * LC-INPUT-03. Sends prototype keys to every route, in the query and in the body, and
 * then looks at a plain answer. The key is an option `cors` reads from an object and
 * the API does not set, so a changed prototype shows as a header nobody asked for.
 */

const MARK = "x-audit-polluted";
const NOBODY = "00000000-0000-4000-8000-000000000000";
// Text, not a list: a careless merge turns a list into an object, which cors skips.
const GADGET_JSON = JSON.stringify({ exposedHeaders: MARK });

/** Written by hand: `JSON.stringify` never writes `__proto__`. */
const bodies = (base: Record<string, unknown>): string[] => {
  const own = JSON.stringify(base).slice(1, -1);
  const join = (extra: string) => `{${own ? `${own},` : ""}${extra}}`;
  return [
    join(`"__proto__":${GADGET_JSON}`),
    join(`"constructor":{"prototype":${GADGET_JSON}}`),
    // Inside the one field that is itself an object.
    join(`"displayOptions":{"__proto__":${GADGET_JSON}}`),
    `[{"__proto__":${GADGET_JSON}}]`,
  ];
};

const QUERIES = [
  "__proto__",
  "constructor[prototype]",
  "filter[__proto__]",
].map((key) => `${encodeURIComponent(`${key}[exposedHeaders]`)}=${MARK}`);

const polluted = ({ status, headers }: Answer): boolean =>
  status !== 200 ||
  (headers.get("access-control-expose-headers") ?? "").includes(MARK);

export const prototype = async (client: AuditClient): Promise<ProbeResult> => {
  const failures: string[] = [];
  let checks = 0;
  // One sends, and the other reads: what is sent can end the sender's session.
  const [reader, sender] = await client.signInAll();
  const plain = () =>
    client.call({
      method: "GET",
      path: "/auth/sessions",
      token: reader.token,
      cookie: reader.cookie,
    });

  const clean = await plain();
  if (polluted(clean)) {
    throw new Error(
      `A plain request already answers ${clean.status} or looks polluted. Start the API again.`,
    );
  }

  for (const operation of operations()) {
    const request = requestFor(operation, ({ kind }) => sender.ids[kind]);
    const join = request.path.includes("?") ? "&" : "?";
    const sent = [
      ...QUERIES.map((query) => ({
        ...request,
        path: `${request.path}${join}${query}`,
      })),
      ...(operation.hasBody
        ? bodies(request.body ?? {}).map((body) => ({ ...request, body }))
        : []),
    ];
    checks += sent.length;
    const answers = await Promise.all(
      sent.map((attempt) =>
        client.call({
          ...attempt,
          // Nothing is deleted: the question is what the keys do on the way in.
          path:
            operation.method === "DELETE"
              ? attempt.path.replace(/[0-9a-f-]{36}/, NOBODY)
              : attempt.path,
          token: sender.token,
          cookie: sender.cookie,
        }),
      ),
    );
    for (const { status } of answers.filter((answer) => answer.status >= 500)) {
      failures.push(`${operation.label}: answered ${status}`);
    }
    if (polluted(await plain())) {
      failures.push(
        `${operation.label}: later answers changed, so the prototype was polluted`,
      );
      // Nothing after this can be told apart in the same process.
      return { checks, failures, note: "Stopped: start the API again." };
    }
  }
  return { checks, failures };
};
