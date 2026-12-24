const QUERY_NUMBER = /^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/;

/**
 * The number a query-string value writes, or `undefined` when it is not one. Written as JSON
 * writes a number, exponent included (JavaScript itself writes 0.0000001 as `1e-7`), since the
 * spec says `type: number`; leading zeros are read as `zQueryInteger` reads them. `Number()`
 * alone reads `"0x10"` as 16, `" 5 "` as 5 and `""` as 0 (#416, ADR-0136). A number too large
 * for a double is not one: it would read as Infinity.
 */
export function parseQueryNumber(text: string): number | undefined {
  if (!QUERY_NUMBER.test(text)) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}
