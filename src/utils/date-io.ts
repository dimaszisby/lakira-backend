// A date from an ISO string the caller has already checked is there. It was
// `parseIsoToDate(iso?: string): Date | undefined`, and both callers cast the
// `undefined` away (#320 X51).
export function parseIsoDate(iso: string): Date {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error("Invalid ISO date-time");
  return d;
}
export function toIso(d: Date): string {
  return d.toISOString();
}
