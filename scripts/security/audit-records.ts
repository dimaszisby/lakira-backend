/**
 * Reads the security framework's Markdown tables: the master checklist, which is the
 * one list of controls, and the index of runs. The start script and the framework
 * test share it, so both read a table the same way (#349).
 *
 * `init-audit-doc-kit.mjs` is run by Node with no loader, which strips the types
 * itself. So nothing here may need compiling: no enum, no parameter property.
 */

export type Control = {
  id: string;
  domain: string;
  control: string;
  method: string;
  asvs: string;
  top10: string;
  ssdf: string;
  mapping: string;
};

const cellsOf = (line: string): string[] =>
  line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());

const firstTable = (markdown: string) => {
  const lines = markdown.split(/\r?\n/).map((line) => line.trim());
  const start = lines.findIndex(
    (line, i) =>
      line.startsWith("|") &&
      (lines[i + 1] ?? "").startsWith("|") &&
      lines[i + 1].includes("---"),
  );
  if (start === -1) throw new Error("Markdown table not found");

  const rows: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    rows.push(cellsOf(line));
  }
  return { header: cellsOf(lines[start]), rows };
};

export const tableHeader = (markdown: string): string[] =>
  firstTable(markdown).header;

/**
 * The first table's rows, by column name. A row with another number of cells throws:
 * skipping it would hide a control or a finding from every check.
 */
export const tableRows = (markdown: string): Record<string, string>[] => {
  const { header, rows } = firstTable(markdown);
  return rows.map((cells) => {
    if (cells.length !== header.length) {
      throw new Error(
        `A table row has ${cells.length} cells and its header ${header.length}: | ${cells[0]} |`,
      );
    }
    return Object.fromEntries(header.map((name, i) => [name, cells[i]]));
  });
};

/** Every control of the master checklist, in its order. */
export const masterControls = (markdown: string): Control[] =>
  tableRows(markdown).map((row) => ({
    id: row["Control ID"],
    domain: row.Domain,
    control: row["Checklist Control"],
    method: row["Verification Method"],
    asvs: row.ASVS,
    top10: row["Top 10"],
    ssdf: row.SSDF,
    mapping: `ASVS: ${row.ASVS}; Top10: ${row["Top 10"]}; SSDF: ${row.SSDF}`,
  }));

/**
 * The newest run the index calls completed. The status starts with the word, so a run
 * that is planned, in progress or was never carried out does not count.
 */
export const newestCompletedRun = (
  index: string,
): { date: string; folder: string } | undefined =>
  tableRows(index)
    .filter((row) => /^completed\b/i.test(row.Status))
    .map((row) => ({
      date: row["Audit Date"].replaceAll("`", ""),
      folder: row.Folder.replaceAll("`", ""),
    }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);

/** What the public row of a private finding may show (evidence-standard.md). */
const PUBLIC_COLUMNS = ["finding_id", "severity", "status", "evidence_refs"];

/** A finding whose detail is in a private advisory until its fix is merged. */
export const isPrivateFinding = (row: Record<string, string>): boolean =>
  /^private\b/i.test(row.evidence_refs.replaceAll("`", ""));

/** The columns of a private finding that say more than they may. */
export const revealingColumns = (row: Record<string, string>): string[] => {
  if (!isPrivateFinding(row)) return [];
  const evidence = /^private: GHSA(-[a-z0-9]{4}){3}$/;
  return Object.entries(row)
    .filter(([column, value]) =>
      column === "evidence_refs"
        ? !evidence.test(value.replaceAll("`", ""))
        : !PUBLIC_COLUMNS.includes(column) && value !== "private",
    )
    .map(([column]) => column);
};
