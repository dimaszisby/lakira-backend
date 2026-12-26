import { getOpenApiDocumentation } from "@/lib/openapi/openapi-docs.js";
import type { Answer } from "../../helpers/request.js";

/**
 * Whether the spec lists an answer the API gave. `jest.setup.ts` asks it of every
 * request an integration test sends, so an operation that answers a status its spec
 * leaves out fails the test that got it. Nine answers were missing, and three tests
 * already got one, unnoticed (#436 J21).
 */
const BASE = "/api/v1";

type Operation = {
  name: string;
  path: RegExp;
  method: string;
  statuses: string[];
};

const operationsOf = (
  paths: Record<string, Record<string, { responses?: object }>>,
): Operation[] =>
  Object.entries(paths)
    // `/metric-logs/stats` before `/metric-logs/{id}`, as the routers have them.
    .sort(([a], [b]) => a.split("{").length - b.split("{").length)
    .flatMap(([route, methods]) =>
      Object.entries(methods).map(([method, { responses = {} }]) => ({
        name: `${method.toUpperCase()} ${route}`,
        path: new RegExp(`^${BASE}${route.replace(/\{\w+\}/g, "[^/]+")}/?$`),
        method: method.toUpperCase(),
        statuses: Object.keys(responses),
      })),
    );

let operations: Operation[] | undefined;

/**
 * Names the operation and the status when the spec leaves it out. A request that is no
 * operation of the spec, an unknown path or a method it lacks, has nothing to be held to.
 */
export const missingFromSpec = ({
  method,
  url,
  status,
}: Answer): string | undefined => {
  operations ??= operationsOf(
    getOpenApiDocumentation().paths as Parameters<typeof operationsOf>[0],
  );
  const [pathname] = url.split("?");
  const operation = operations.find(
    (candidate) =>
      candidate.method === method && candidate.path.test(pathname!),
  );
  return !operation || operation.statuses.includes(String(status))
    ? undefined
    : `${operation.name} answered ${status}`;
};

const missing = new Set<string>();

/** Notes an answer the spec leaves out. `jest.setup.ts` hands it every one. */
export const holdToTheSpec = (answer: Answer): void => {
  const problem = missingFromSpec(answer);
  if (problem) missing.add(problem);
};

/** Throws, naming what was noted since the last call: run after each test. */
export const failOnMissingAnswers = (): void => {
  const found = [...missing];
  missing.clear();
  if (found.length > 0) {
    throw new Error(
      `The OpenAPI spec does not list what the API answered: ${found.join("; ")}. Add it in src/lib/openapi/openapi-docs.ts.`,
    );
  }
};
