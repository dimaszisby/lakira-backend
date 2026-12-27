import fs from "node:fs";
import path from "node:path";
import type { ReceivedMetric } from "./otlp-collector.js";

/** What observability/ holds for a fork, read for the tests that hold it to the app (#241). */
const ROOT = path.resolve(__dirname, "../../observability");
export const DASHBOARD = path.join(ROOT, "dashboards/api-overview.json");
export const ALERTS = path.join(ROOT, "alerts/api.rules.yml");
const FILES = { dashboard: DASHBOARD, alerts: ALERTS };
export const REFERENCE_PAGE = path.resolve(
  __dirname,
  "../../docs/reference/telemetry.md",
);

/** Each metric the files name: every selector in them is written `name{…}`. */
export const metricsNamedIn = (...files: (keyof typeof FILES)[]): string[] => [
  ...new Set(
    files.flatMap((file) =>
      [
        ...fs
          .readFileSync(FILES[file], "utf-8")
          .matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\{/g),
      ].map((match) => match[1]!),
    ),
  ),
];

/** The names in the first column of each table under one `##` heading of the reference page. */
export const tableNames = (heading: string, table?: number): string[] => {
  const section = fs
    .readFileSync(REFERENCE_PAGE, "utf-8")
    .split(/^## /m)
    .find((text) => text.startsWith(`${heading}\n`));
  if (!section) throw new Error(`No "## ${heading}" in ${REFERENCE_PAGE}`);
  const tables = section.match(/(?:^\|.*\n)+/gm) ?? [];
  return (table === undefined ? tables : tables.slice(table, table + 1))
    .flatMap((text) => text.split("\n").slice(2))
    .flatMap((row) => /^\| `([^`]+)`/.exec(row)?.[1] ?? []);
};

const UNITS: Record<string, string> = { s: "_seconds", By: "_bytes" };

/** What Prometheus calls a metric sent over OTLP: its name, its unit, and its type's ending. */
export const prometheusNames = ({
  name,
  unit,
  type,
  monotonic,
}: Pick<ReceivedMetric, "name" | "unit" | "type" | "monotonic">): string[] => {
  const base = `${name.replaceAll(".", "_")}${UNITS[unit] ?? ""}`;
  if (type === "histogram") {
    return ["_bucket", "_count", "_sum"].map((ending) => base + ending);
  }
  if (type === "sum" && monotonic) return [`${base}_total`];
  return [unit === "1" ? `${base}_ratio` : base];
};
