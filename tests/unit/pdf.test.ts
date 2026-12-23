import { describe, expect, it } from "vitest";
import { createPdf, pdfSafeText, wrapPdfText } from "@/lib/pdf";

function decodePdf(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes);
}

describe("pdfSafeText", () => {
  it("normalizes nullish and unicode punctuation to ASCII", () => {
    expect(pdfSafeText(null)).toBe("");
    expect(pdfSafeText(undefined)).toBe("");
    expect(pdfSafeText("Grade \u2013 A \u2014 100% \u201cpass\u201d")).toBe(
      'Grade - A - 100% "pass"',
    );
    expect(pdfSafeText("caf\u00e9")).toBe("caf?");
  });

  it("replaces control characters with spaces and keeps printable ASCII", () => {
    expect(pdfSafeText("line1\nline2\tend\r")).toBe("line1 line2 end ");
    expect(pdfSafeText("\u0000\u0007")).toBe("??");
    expect(pdfSafeText(42)).toBe("42");
  });
});

describe("wrapPdfText", () => {
  it("wraps words at the maximum width", () => {
    expect(wrapPdfText("one two three four", 32, 8)).toEqual([
      "one two",
      "three",
      "four",
    ]);
  });

  it("breaks long words across multiple lines", () => {
    const lines = wrapPdfText("abcdefghijklmnop", 20, 8);
    expect(lines).toEqual(["abcde", "fghij", "klmno", "p"]);
  });

  it("returns a single empty line for blank input", () => {
    expect(wrapPdfText("   \n\t", 100)).toEqual([""]);
  });

  it("collapses internal whitespace", () => {
    expect(wrapPdfText("a   b\n\tc", 200, 8)).toEqual(["a b c"]);
  });
});

describe("createPdf", () => {
  it("emits a valid single-page PDF document with escaped text", () => {
    const bytes = createPdf({
      title: "Report (Test)",
      subtitle: "Lab A",
      metadata: ["Generated: 2026-12-23"],
      sections: [
        {
          heading: "Summary",
          paragraphs: ["Pass rate 85%"],
          table: {
            columns: [
              { header: "Student", width: 2 },
              { header: "Marks", width: 1, align: "right" },
            ],
            rows: [["Aarav (CSE)", 19]],
          },
        },
      ],
      footer: "Alpha Lab - Results",
    });
    const text = decodePdf(bytes);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.endsWith("%%EOF\n")).toBe(true);
    expect(text).toContain("/Type /Catalog");
    expect(text).toContain("/Count 1");
    expect(text).toContain("Report \\(Test\\)");
    expect(text).toContain("Aarav \\(CSE\\)");
    expect(text).toContain("Pass rate 85%");
    expect(text).toContain("Page 1 of 1");
    expect(text).toContain("Alpha Lab - Results");
    expect(text).toContain("xref");
    expect(text).toContain("startxref");
  });

  it("paginates long tables and numbers every page", () => {
    const rows = Array.from({ length: 140 }, (_, index) => [
      `STU-${String(index + 1).padStart(4, "0")}`,
      `Student ${index + 1}`,
      index % 2 === 0 ? "ACCEPTED" : "WRONG_ANSWER",
      `${(index % 20) + 1}/20`,
    ]);
    const bytes = createPdf({
      title: "Assignment Results",
      metadata: ["Total rows: 140"],
      sections: [
        {
          heading: "Results",
          table: {
            columns: [
              { header: "Student ID", width: 1.2 },
              { header: "Name", width: 2 },
              { header: "Status", width: 1.4 },
              { header: "Marks", width: 0.8, align: "right" },
            ],
            rows,
          },
        },
      ],
      footer: "Page footer",
    });
    const text = decodePdf(bytes);
    expect(text).toContain("%PDF-1.4");
    const countMatch = /\/Count (\d+)/.exec(text);
    expect(countMatch).not.toBeNull();
    const pageCount = Number(countMatch?.[1]);
    expect(pageCount).toBeGreaterThan(1);
    for (let page = 1; page <= pageCount; page += 1) {
      expect(text).toContain(`Page ${page} of ${pageCount}`);
    }
    expect(text).toContain("STU-0001");
    expect(text).toContain("STU-0140");
  });

  it("is deterministic for identical inputs", () => {
    const input = {
      title: "Deterministic",
      sections: [{ paragraphs: ["Same output"] }],
    };
    expect(Array.from(createPdf(input))).toEqual(Array.from(createPdf(input)));
  });
});
