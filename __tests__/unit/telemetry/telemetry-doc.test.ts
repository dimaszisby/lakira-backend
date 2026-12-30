import fs from "node:fs";
import { describe, expect, it } from "@jest/globals";
import { METRIC_ATTRIBUTES } from "@/telemetry/metric-views.js";
import { SPAN_ATTRIBUTES } from "@/telemetry/scrubbing-exporter.js";
import {
  ALERTS,
  DASHBOARD,
  REFERENCE_PAGE,
  metricsNamedIn,
  tableNames,
} from "../../helpers/observability-files.js";

/**
 * #241, ADR-0150: the reference page is where someone reads what leaves the app, so it holds
 * the code's own lists. That the app really sends each metric is the integration test's part.
 */
describe("docs/reference/telemetry.md (#241)", () => {
  it("lists exactly the trace attributes that may leave", () => {
    expect(tableNames("Traces").sort()).toEqual([...SPAN_ATTRIBUTES].sort());
  });

  it("lists exactly what a metric may be split by", () => {
    expect(tableNames("Metrics", 1).sort()).toEqual(
      [...METRIC_ATTRIBUTES].sort(),
    );
  });

  it("explains every metric that the dashboard and the alerts use", () => {
    const page = fs.readFileSync(REFERENCE_PAGE, "utf-8");
    const names = metricsNamedIn("dashboard", "alerts");

    expect(names.length).toBeGreaterThan(5);
    expect(
      names.filter(
        (name) =>
          !page.includes(`\`${name.replace(/_(?:bucket|count|sum)$/, "")}\``) &&
          !page.includes(`\`${name}\``),
      ),
    ).toEqual([]);
  });
});

/** #241: a fork imports these two files as they are, whatever it is called. */
describe("observability/ (#241)", () => {
  it.each([
    ["the dashboard", DASHBOARD],
    ["the alerts", ALERTS],
  ])("%s names no app, and no Grafana of ours", (_label, file) => {
    const text = fs.readFileSync(file, "utf-8");
    expect(text).not.toMatch(/lakira/i);
    expect(text).not.toMatch(/grafana\.net|"uid": "(?:prometheus|tempo)"/);
  });

  it("takes the service and both data sources from the dashboard's own menus", () => {
    const { panels, templating } = JSON.parse(
      fs.readFileSync(DASHBOARD, "utf-8"),
    ) as {
      panels: { title: string; targets: Record<string, string>[] }[];
      templating: { list: { name: string }[] };
    };

    expect(templating.list.map(({ name }) => name)).toEqual([
      "service",
      "metrics",
      "traces",
    ]);
    expect(panels).toHaveLength(15);
    for (const { title, targets } of panels) {
      for (const target of targets) {
        expect(`${title}: ${target.expr ?? target.query}`).toContain(
          "$service",
        );
      }
    }
  });
});
