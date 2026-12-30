/**
 * The `--include-*` and `--exclude-*` flags that choose what a contract run covers: the
 * operations `SCHEMATHESIS_*_ENDPOINTS` names, or the default tags less the exclusions.
 *
 * Never both. Schemathesis 4 joins its include filters with OR, so an operation named next to
 * the tags narrows nothing. And never by `operationId`, which no operation has. Either way a
 * run scoped to one operation sent every one of the default tags (#423 K25).
 */
const METHODS = new Set([
  "GET",
  "PUT",
  "POST",
  "DELETE",
  "OPTIONS",
  "HEAD",
  "PATCH",
  "TRACE",
]);

/** The spec's operations as Schemathesis names them: `GET /organizations/{id}/members`. */
const operationNames = (spec) =>
  new Set(
    Object.entries(spec.paths).flatMap(([route, item]) =>
      Object.keys(item)
        .map((method) => method.toUpperCase())
        .filter((method) => METHODS.has(method))
        .map((method) => `${method} ${route}`),
    ),
  );

export const selectionArgs = ({ spec, tags, excluded = [], endpoints }) => {
  if (!endpoints?.trim()) {
    return [
      ...tags.flatMap((tag) => ["--include-tag", tag]),
      ...excluded.flatMap((name) => ["--exclude-name", name]),
    ];
  }

  const named = endpoints
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => name.replace(/^\S+(?=\s)/, (word) => word.toUpperCase()));
  const known = operationNames(spec);
  const unknown = named.filter((name) => !known.has(name));
  if (!named.length || unknown.length) {
    throw new Error(
      `SCHEMATHESIS_*_ENDPOINTS takes operations of the spec, such as "GET /organizations,DELETE /invites/{id}". Not in it: ${
        unknown.join(", ") || "none was named"
      }.`,
    );
  }
  return named.flatMap((name) => ["--include-name", name]);
};
