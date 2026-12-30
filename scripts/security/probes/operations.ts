import fs from "node:fs";
import { OPENAPI_SPEC_FILE } from "../../openapi-spec-path.js";

/**
 * Every route, read from the OpenAPI file, so a new one is covered without anyone
 * adding it here (#349). A route whose id has a new kind of owner stops the probe.
 */

type Schema = {
  $ref?: string;
  type?: string | string[];
  format?: string;
  pattern?: string;
  enum?: unknown[];
  example?: unknown;
  minLength?: number;
  minimum?: number;
  properties?: Record<string, Schema>;
  required?: string[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
};
type Parameter = {
  $ref?: string;
  name: string;
  in: string;
  required?: boolean;
  style?: string;
  schema?: Schema;
};
type SpecOperation = {
  security?: unknown[];
  parameters?: Parameter[];
  requestBody?: {
    content?: Record<
      string,
      { schema?: Schema; example?: unknown; examples?: Record<string, unknown> }
    >;
  };
  responses?: Record<string, unknown>;
};
type Spec = { paths: Record<string, Record<string, SpecOperation>> };

export type IdKind =
  | "organization"
  | "membership"
  | "invite"
  // example-domain:start
  | "category"
  | "metric"
  | "settings"
  | "log"
  // example-domain:end
  | "session";

/** A place in a request that names something someone owns. */
export type Slot = {
  where: "path" | "query" | "body";
  name: string;
  kind: IdKind;
};

export type Operation = {
  method: string;
  path: string;
  /** `GET /organizations/{id}/members` */
  label: string;
  signedIn: boolean;
  statuses: string[];
  slots: Slot[];
  /** A body the route takes, with no id in it. */
  body?: Record<string, unknown>;
  hasBody: boolean;
  queryNames: string[];
};

const KIND_BY_COLLECTION: Record<string, IdKind> = {
  "/organizations/": "organization",
  "/memberships/": "membership",
  "/invites/": "invite",
  // example-domain:start
  "/metric-categories/": "category",
  "/metric-settings/": "settings",
  "/metric-logs/": "log",
  "/metrics/": "metric",
  // example-domain:end
  "/auth/sessions/": "session",
};
const KIND_BY_NAME: Record<string, IdKind> = {
  organizationId: "organization",
  // example-domain:start
  categoryId: "category",
  metricId: "metric",
  originalMetricId: "metric",
  // example-domain:end
};

const spec = JSON.parse(fs.readFileSync(OPENAPI_SPEC_FILE, "utf8")) as Spec;

const resolve = <T extends { $ref?: string }>(value: T): T => {
  if (!value.$ref) return value;
  const found = value.$ref
    .slice(2)
    .split("/")
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown>)[key],
      spec,
    );
  return resolve(found as T);
};

const kindOfPathId = (path: string, name: string): IdKind => {
  if (KIND_BY_NAME[name]) return KIND_BY_NAME[name];
  const collection = Object.keys(KIND_BY_COLLECTION).find((prefix) =>
    path.startsWith(`${prefix}{${name}}`),
  );
  if (!collection) {
    throw new Error(
      `${path}: no seeded id for {${name}}. Add what it names to scripts/security/probes/operations.ts and to the seed.`,
    );
  }
  return KIND_BY_COLLECTION[collection];
};

const sample = (raw: Schema, name = ""): unknown => {
  const schema = resolve(raw);
  if (schema.example !== undefined) return schema.example;
  if (schema.enum) return schema.enum[0];
  const branch = schema.anyOf?.[0] ?? schema.oneOf?.[0] ?? schema.allOf?.[0];
  if (branch) return sample(branch, name);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "object") return sampleObject(schema);
  if (type === "array") return [];
  if (type === "boolean") return true;
  if (type === "number" || type === "integer") {
    return Math.max(schema.minimum ?? 1, 1);
  }
  if (schema.format === "email") return "someone@audit.example.com";
  if (schema.pattern?.includes("#")) return "#123456";
  return "audit".padEnd(schema.minLength ?? 0, "x");
};

/** What is required, or the first field when nothing is: an empty update is refused. */
const sampleObject = (schema: Schema): Record<string, unknown> => {
  const fields = Object.entries(schema.properties ?? {}).filter(
    ([name]) => !KIND_BY_NAME[name],
  );
  const required = fields.filter(([name]) => schema.required?.includes(name));
  return Object.fromEntries(
    (required.length > 0 ? required : fields.slice(0, 1)).map(
      ([name, field]) => [name, sample(field, name)],
    ),
  );
};

const bodyOf = (operation: SpecOperation) => {
  const content = operation.requestBody?.content?.["application/json"];
  if (!content?.schema) return undefined;
  const schema = resolve(content.schema);
  const examples = Object.values(content.examples ?? {}) as {
    value?: unknown;
  }[];
  const example = (content.example ??
    examples[0]?.value ??
    schema.example ??
    sampleObject(schema)) as Record<string, unknown>;
  const ids = Object.keys(schema.properties ?? {}).filter(
    (name) => KIND_BY_NAME[name],
  );
  return {
    ids,
    body: Object.fromEntries(
      Object.entries(example).filter(([name]) => !KIND_BY_NAME[name]),
    ),
  };
};

const querySlots = (parameters: Parameter[]): Slot[] =>
  parameters
    .filter((parameter) => parameter.in === "query")
    .flatMap((parameter) => {
      if (KIND_BY_NAME[parameter.name]) return [parameter.name];
      if (parameter.style !== "deepObject" || !parameter.schema) return [];
      // `filter[metricId]=…`
      return Object.keys(resolve(parameter.schema).properties ?? {})
        .filter((name) => KIND_BY_NAME[name])
        .map((name) => `${parameter.name}[${name}]`);
    })
    .map((name) => ({
      where: "query",
      name,
      kind: KIND_BY_NAME[/\[(\w+)\]$/.exec(name)?.[1] ?? name],
    }));

/** It ends the caller's own membership, and with it all they could still call. */
export const isLeaving = ({ label }: Pick<Operation, "label">): boolean =>
  label === "POST /auth/leave-org";

/** Leaving is the last one, so a probe that sends each in turn still has its caller. */
export const operations = (): Operation[] =>
  readOperations().toSorted(
    (a, b) => Number(isLeaving(a)) - Number(isLeaving(b)),
  );

const readOperations = (): Operation[] =>
  Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([, operation]) => operation.responses)
      .map(([method, operation]) => {
        const parameters = (operation.parameters ?? []).map(resolve);
        const body = bodyOf(operation);
        const pathNames = [...path.matchAll(/\{(\w+)\}/g)].map(([, n]) => n);
        return {
          method: method.toUpperCase(),
          path,
          label: `${method.toUpperCase()} ${path}`,
          signedIn: (operation.security ?? []).length > 0,
          statuses: Object.keys(operation.responses ?? {}),
          slots: [
            ...pathNames.map(
              (name): Slot => ({
                where: "path",
                name,
                kind: kindOfPathId(path, name),
              }),
            ),
            ...querySlots(parameters),
            ...(body?.ids ?? []).map(
              (name): Slot => ({
                where: "body",
                name,
                kind: KIND_BY_NAME[name],
              }),
            ),
          ],
          body: body?.body,
          hasBody: body !== undefined,
          queryNames: parameters
            .filter((parameter) => parameter.in === "query")
            .map((parameter) => parameter.name),
        };
      }),
  );

/** Its body, with the caller's real password where it asks for one. */
export const withPassword = (
  { body }: Operation,
  currentPassword: string,
): Operation["body"] =>
  body && "currentPassword" in body ? { ...body, currentPassword } : body;

/** The request that puts `ids` in an operation's slots. */
export const requestFor = (
  operation: Operation,
  idFor: (slot: Slot) => string,
  body: Record<string, unknown> | undefined = operation.body,
) => {
  const query = new URLSearchParams();
  let path = operation.path;
  const bodyIds: Record<string, string> = {};
  for (const slot of operation.slots) {
    const id = idFor(slot);
    if (slot.where === "path") path = path.replace(`{${slot.name}}`, id);
    if (slot.where === "query") query.set(slot.name, id);
    if (slot.where === "body") bodyIds[slot.name] = id;
  }
  return {
    method: operation.method,
    path: query.size > 0 ? `${path}?${query}` : path,
    body: operation.hasBody ? { ...body, ...bodyIds } : undefined,
  };
};
