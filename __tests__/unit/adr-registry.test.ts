import fs from "fs";
import path from "path";

/**
 * A new decision record takes the number after the highest `adr-NNNN` file.
 * The registry once gave that number in words, and named one already taken
 * (#462 G40). Two branches can still take the same number, and merge cleanly:
 * their files have different names.
 */
const RECORDS = path.resolve(__dirname, "../../docs/explanation/decisions");

const files = fs
  .readdirSync(RECORDS)
  .filter((file) => file.startsWith("adr-"))
  .sort();

/** The file each row of the registry's table links to. */
const listed = [
  ...fs
    .readFileSync(path.join(RECORDS, "README.md"), "utf-8")
    .matchAll(/^\| \[ADR-\d{4}\]\(\.\/([^)]+)\)/gm),
].map((row) => row[1]);

describe("the ADR registry", () => {
  it("numbers the records from 0001, one file each, with no gap", () => {
    expect(files.map((file) => file.slice(0, 9))).toEqual(
      files.map((_, index) => `adr-${String(index + 1).padStart(4, "0")}-`),
    );
  });

  it("lists every record once, in order, and nothing else", () => {
    expect(listed).toEqual(files);
  });
});
