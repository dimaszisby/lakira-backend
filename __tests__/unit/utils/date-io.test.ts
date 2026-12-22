import { describe, it, expect } from "@jest/globals";
import { parseIsoDate, toIso } from "@/utils/date-io.js";

describe("date-io utils", () => {
  describe("parseIsoDate", () => {
    it("returns a Date instance when ISO is valid", () => {
      const iso = "2024-12-01T06:30:00.000Z";
      const parsed = parseIsoDate(iso);

      expect(parsed).toBeInstanceOf(Date);
      expect(parsed.toISOString()).toBe(iso);
    });

    it("throws when ISO is invalid or empty", () => {
      expect(() => parseIsoDate("not-a-date")).toThrow("Invalid ISO date-time");
      expect(() => parseIsoDate("")).toThrow("Invalid ISO date-time");
    });
  });

  describe("toIso", () => {
    it("serializes Date instances to ISO strings", () => {
      const date = new Date("2025-05-01T00:00:00.000Z");

      expect(toIso(date)).toBe("2025-05-01T00:00:00.000Z");
    });
  });
});
