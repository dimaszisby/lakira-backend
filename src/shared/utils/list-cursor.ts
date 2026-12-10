/**
 * The `after` cursor of a list: opaque base64url of the JSON
 * `{ sort, id, <the sort's key> }` of the last row a page read (ADR-0112).
 *
 * Each list declares its cursor once with `defineListCursor`: the sorts it
 * takes, the fields a cursor may carry and their kinds, and which field each
 * sort pages by. The list's query schema refuses a value `decode` rejects
 * (`zListCursor`), and its repository decodes the same value with the same
 * codec, so nothing the client made up reaches the SQL. A cursor answered
 * 500 when its id or date reached Postgres unchecked (#317 Y12, Q20).
 */

export type ListCursorKind = "date" | "number" | "string" | "boolean";

type KindValue = {
  date: string;
  number: number;
  string: string;
  boolean: boolean;
};

export type ListCursorFields = Readonly<Record<string, ListCursorKind>>;

export type ListCursor<S extends string, F extends ListCursorFields> = {
  sort: S;
  id: string;
} & { -readonly [K in keyof F]?: KindValue[F[K]] };

export type ListCursorSpec<S extends string, F extends ListCursorFields> = {
  /** Every sort the list's query schema takes. */
  readonly sorts: readonly S[];
  /** Every field a cursor may carry beyond `sort` and `id`, by kind. */
  readonly fields: F;
  /** The field a sort pages by: a cursor for that sort must carry it. */
  readonly keyOf: (sort: S) => keyof F & string;
};

export type ListCursorCodec<S extends string, F extends ListCursorFields> = {
  readonly encode: (cursor: ListCursor<S, F>) => string;
  /** The cursor, or null unless every field is present and of its kind. */
  readonly decode: (raw: string) => ListCursor<S, F> | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A date as `encode` writes one, `toISOString`, in years 1 to 9999. JavaScript
 * also writes year 0 and signed six-digit years that way; Postgres has no
 * year 0, and refused one with a 500 (#317 PR 2 review M1).
 */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const isIsoDate = (value: string): boolean => {
  if (!ISO_DATE.test(value) || value.startsWith("0000-")) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
};

/**
 * base64url, unpadded, and short: Node's decoder skips characters outside the
 * alphabet, so without this many strings decoded to one cursor and each made a
 * cache key of its own (review L4). The cap is far above any cursor the API
 * writes: the longest carries a 128-character metric name, a few hundred bytes.
 */
const RAW_CURSOR = /^[A-Za-z0-9_-]{1,4096}$/;

const fits = (value: unknown, kind: ListCursorKind): boolean => {
  switch (kind) {
    case "date":
      return typeof value === "string" && isIsoDate(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const defineListCursor = <
  S extends string,
  const F extends ListCursorFields,
>(
  spec: ListCursorSpec<S, F>,
): ListCursorCodec<S, F> => ({
  encode: (cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url"),

  decode: (raw) => {
    if (!RAW_CURSOR.test(raw)) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    } catch {
      return null;
    }
    if (!isRecord(parsed)) return null;

    const { sort, id } = parsed;
    if (typeof sort !== "string" || !spec.sorts.includes(sort as S)) {
      return null;
    }
    if (typeof id !== "string" || !UUID.test(id)) return null;

    const key = spec.keyOf(sort as S);
    const cursor: Record<string, unknown> = { sort, id };
    for (const [field, kind] of Object.entries(spec.fields)) {
      const value = parsed[field];
      if (value === undefined) {
        if (field === key) return null;
        continue;
      }
      if (!fits(value, kind)) return null;
      cursor[field] = value;
    }
    return cursor as ListCursor<S, F>;
  },
});

/** The field a sort such as `-createdAt` orders by: `createdAt`. */
export const sortField = <S extends string>(sort: S): string =>
  sort.startsWith("-") ? sort.slice(1) : sort;
