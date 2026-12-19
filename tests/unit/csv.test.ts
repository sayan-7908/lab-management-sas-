import { describe, expect, it } from "vitest";
import { escapeCsvCell, toCsv } from "@/lib/csv";

describe("escapeCsvCell", () => {
  it("returns empty text for nullish values", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
  });

  it("leaves ordinary values untouched", () => {
    expect(escapeCsvCell("Aarav Mehta")).toBe("Aarav Mehta");
    expect(escapeCsvCell(42)).toBe("42");
    expect(escapeCsvCell("CSE")).toBe("CSE");
  });

  it("quotes cells containing commas, quotes, or newlines", () => {
    expect(escapeCsvCell("Mehta, Aarav")).toBe('"Mehta, Aarav"');
    expect(escapeCsvCell('He said "hello"')).toBe('"He said ""hello"""');
    expect(escapeCsvCell("line one\nline two")).toBe('"line one\nline two"');
    expect(escapeCsvCell("carriage\rreturn")).toBe('"carriage\rreturn"');
    expect(escapeCsvCell("carriage\rreturn, here")).toBe(
      '"carriage\rreturn, here"',
    );
  });

  it.each([
    "=SUM(A1:A2)",
    "+1+1",
    "-2+3",
    "@SUM(A1:A2)",
    "\tleading tab",
    "\rleading carriage return",
    "  =hidden formula",
  ])("neutralizes spreadsheet formula injection for %j", (value) => {
    const escaped = escapeCsvCell(value);
    expect(escaped.startsWith("'") || escaped.startsWith("\"'")).toBe(true);
    expect(escaped).toContain(value);
  });

  it("quotes formula cells that also contain delimiters", () => {
    expect(escapeCsvCell('=HYPERLINK("https://example.com","click")')).toBe(
      '"\'=HYPERLINK(""https://example.com"",""click"")"',
    );
  });
});

describe("toCsv", () => {
  it("includes a UTF-8 BOM and CRLF line endings by default", () => {
    const csv = toCsv(
      ["Student ID", "Name"],
      [
        ["STU-1", "Aarav Mehta"],
        ["STU-2", "Meera, Nair"],
        ['STU-3', '=cmd|" /C calc"!A0'],
      ],
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.slice(1)).toBe(
      [
        "Student ID,Name",
        "STU-1,Aarav Mehta",
        'STU-2,"Meera, Nair"',
        'STU-3,"\'=cmd|"" /C calc""!A0"',
      ].join("\r\n") + "\r\n",
    );
  });

  it("can omit the BOM", () => {
    const csv = toCsv(["A", "B"], [["1", "2"]], { bom: false });
    expect(csv).toBe("A,B\r\n1,2\r\n");
  });

  it("escapes header cells with special characters", () => {
    const csv = toCsv(['Name, "full"'], [["Value"]], { bom: false });
    expect(csv).toBe('"Name, ""full"""\r\nValue\r\n');
  });
});
