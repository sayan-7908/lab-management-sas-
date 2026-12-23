/**
 * Minimal dependency-free PDF 1.4 generator for server-side report exports.
 * It emits single-font (Helvetica) text and simple tables with ASCII-only
 * content, making offsets deterministic and preventing markup/control injection.
 * This is intentionally limited to the report needs of the application.
 */

export interface PdfTableColumn {
  header: string;
  /** Relative width used to distribute the printable page width. */
  width: number;
  align?: "left" | "right";
}

export interface PdfTable {
  columns: PdfTableColumn[];
  rows: Array<Array<string | number | null | undefined>>;
}

export interface PdfSection {
  heading?: string;
  paragraphs?: string[];
  table?: PdfTable;
}

export interface PdfDocumentInput {
  title: string;
  subtitle?: string;
  metadata?: string[];
  sections: PdfSection[];
  footer?: string;
}

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 36;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const BODY_SIZE = 9;
const HEADING_SIZE = 11;
const TITLE_SIZE = 16;
const LINE_HEIGHT = 12;

const UNICODE_REPLACEMENTS: Record<string, string> = {
  "\u2013": "-",
  "\u2014": "-",
  "\u2212": "-",
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u2022": "*",
  "\u2026": "...",
  "\u00a0": " ",
};

/** Converts text to printable ASCII safe for PDF literal strings. */
export function pdfSafeText(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  let output = "";
  for (const character of text) {
    const replacement = UNICODE_REPLACEMENTS[character];
    if (replacement !== undefined) {
      output += replacement;
      continue;
    }
    const code = character.codePointAt(0) ?? 0;
    if (character === "\n" || character === "\r" || character === "\t") {
      output += " ";
    } else if (code >= 32 && code <= 126) {
      output += character;
    } else {
      output += "?";
    }
  }
  return output;
}

function escapePdfString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function truncateToWidth(text: string, maxWidth: number, fontSize: number): string {
  const maxChars = Math.max(1, Math.floor(maxWidth / (fontSize * 0.5)));
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - 3)}...`;
}

/** Wraps text to a maximum pixel width using Helvetica's approximate metrics. */
export function wrapPdfText(
  value: unknown,
  maxWidth: number,
  fontSize: number = BODY_SIZE,
): string[] {
  const text = pdfSafeText(value).replace(/\s+/g, " ").trim();
  if (text.length === 0) return [""];
  const maxChars = Math.max(1, Math.floor(maxWidth / (fontSize * 0.5)));
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (word.length > maxChars) {
      if (current.length > 0) {
        lines.push(current);
        current = "";
      }
      for (let index = 0; index < word.length; index += maxChars) {
        lines.push(word.slice(index, index + maxChars));
      }
      continue;
    }
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

interface TextCommand {
  text: string;
  x: number;
  y: number;
  font: "F1" | "F2";
  size: number;
}

interface PageBuilder {
  commands: TextCommand[];
  rects: Array<{ x: number; y: number; width: number; height: number }>;
}

function addText(
  page: PageBuilder,
  text: string,
  x: number,
  y: number,
  options: { font?: "F1" | "F2"; size?: number } = {},
) {
  page.commands.push({
    text: pdfSafeText(text),
    x,
    y,
    font: options.font ?? "F1",
    size: options.size ?? BODY_SIZE,
  });
}

function addRect(
  page: PageBuilder,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  page.rects.push({ x, y, width, height });
}

export function createPdf(input: PdfDocumentInput): Uint8Array {
  const pages: PageBuilder[] = [];
  let page: PageBuilder = { commands: [], rects: [] };
  pages.push(page);
  let cursorY = PAGE_HEIGHT - MARGIN;

  const newPage = () => {
    page = { commands: [], rects: [] };
    pages.push(page);
    cursorY = PAGE_HEIGHT - MARGIN;
  };

  const ensureSpace = (height: number) => {
    if (cursorY - height < MARGIN + 16) newPage();
  };

  const writeLines = (
    lines: string[],
    options: {
      font?: "F1" | "F2";
      size?: number;
      lineHeight?: number;
      indent?: number;
    } = {},
  ) => {
    const size = options.size ?? BODY_SIZE;
    const lineHeight = options.lineHeight ?? LINE_HEIGHT;
    const indent = options.indent ?? 0;
    for (const line of lines) {
      ensureSpace(lineHeight);
      cursorY -= lineHeight;
      addText(page, line, MARGIN + indent, cursorY, {
        font: options.font,
        size,
      });
    }
  };

  // Header block.
  const titleLines = wrapPdfText(input.title, CONTENT_WIDTH, TITLE_SIZE);
  writeLines(titleLines, {
    font: "F2",
    size: TITLE_SIZE,
    lineHeight: TITLE_SIZE + 4,
  });
  if (input.subtitle) {
    cursorY -= 2;
    writeLines(wrapPdfText(input.subtitle, CONTENT_WIDTH, HEADING_SIZE), {
      size: HEADING_SIZE,
      lineHeight: HEADING_SIZE + 4,
    });
  }
  if (input.metadata && input.metadata.length > 0) {
    cursorY -= 2;
    for (const entry of input.metadata) {
      writeLines(wrapPdfText(entry, CONTENT_WIDTH, BODY_SIZE), { size: BODY_SIZE });
    }
  }
  cursorY -= 8;

  const drawTable = (table: PdfTable) => {
    if (table.columns.length === 0) return;
    const totalWeight =
      table.columns.reduce((sum, column) => sum + Math.max(1, column.width), 0) ||
      1;
    const widths = table.columns.map(
      (column) => (Math.max(1, column.width) / totalWeight) * CONTENT_WIDTH,
    );
    const rowPadding = 2;
    const cellFont = 8;
    const cellLineHeight = 10;

    const drawRow = (
      cells: Array<string | number | null | undefined>,
      options: { header?: boolean } = {},
    ) => {
      const wrapped = cells.map((cell, index) =>
        wrapPdfText(cell, widths[index]! - 4, cellFont),
      );
      const lineCount = Math.max(1, ...wrapped.map((lines) => lines.length));
      const rowHeight = lineCount * cellLineHeight + rowPadding * 2;
      ensureSpace(rowHeight);
      const top = cursorY;
      cursorY -= rowHeight;
      if (options.header) {
        addRect(page, MARGIN, cursorY, CONTENT_WIDTH, rowHeight);
      }
      let x = MARGIN;
      wrapped.forEach((lines, index) => {
        const column = table.columns[index]!;
        const width = widths[index]!;
        lines.forEach((line, lineIndex) => {
          const y = top - rowPadding - cellLineHeight * (lineIndex + 1) + 1;
          const textWidth = line.length * cellFont * 0.5;
          const textX =
            column.align === "right" ? x + width - 2 - textWidth : x + 2;
          addText(page, line, Math.max(x + 1, textX), y, {
            font: options.header ? "F2" : "F1",
            size: cellFont,
          });
        });
        x += width;
      });
    };

    drawRow(
      table.columns.map((column) => column.header),
      { header: true },
    );
    for (const row of table.rows) {
      drawRow(row);
    }
    cursorY -= 6;
  };

  for (const section of input.sections) {
    if (section.heading) {
      ensureSpace(HEADING_SIZE + 14);
      cursorY -= 6;
      writeLines(wrapPdfText(section.heading, CONTENT_WIDTH, HEADING_SIZE), {
        font: "F2",
        size: HEADING_SIZE,
        lineHeight: HEADING_SIZE + 3,
      });
    }
    if (section.paragraphs) {
      for (const paragraph of section.paragraphs) {
        writeLines(wrapPdfText(paragraph, CONTENT_WIDTH, BODY_SIZE), {
          size: BODY_SIZE,
        });
      }
    }
    if (section.table) {
      drawTable(section.table);
    }
  }

  // Footer with page numbers on every page.
  pages.forEach((current, index) => {
    const footerText = pdfSafeText(
      input.footer ?? "College Code Hub",
    );
    const pageLabel = `Page ${index + 1} of ${pages.length}`;
    addText(current, truncateToWidth(footerText, CONTENT_WIDTH - 100, 8), MARGIN, 20, {
      size: 8,
    });
    addText(
      current,
      pageLabel,
      PAGE_WIDTH - MARGIN - pageLabel.length * 4,
      20,
      { size: 8 },
    );
  });

  // Build PDF objects. All text is ASCII so string length equals byte length.
  const objects: string[] = [];
  const pageObjectIds: number[] = [];
  const firstPageObjectId = 5;
  pages.forEach((_page, index) => {
    pageObjectIds.push(firstPageObjectId + index * 2);
  });

  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] =
    `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[4] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";

  pages.forEach((current, index) => {
    const pageId = firstPageObjectId + index * 2;
    const contentId = pageId + 1;
    const commands: string[] = [];
    for (const rect of current.rects) {
      commands.push(
        `0.92 g ${rect.x.toFixed(2)} ${rect.y.toFixed(2)} ${rect.width.toFixed(2)} ${rect.height.toFixed(2)} re f 0 g`,
      );
    }
    for (const command of current.commands) {
      commands.push(
        `BT /${command.font} ${command.size} Tf 1 0 0 1 ${command.x.toFixed(2)} ${command.y.toFixed(2)} Tm (${escapePdfString(command.text)}) Tj ET`,
      );
    }
    const stream = commands.join("\n");
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] =
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  let output = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id += 1) {
    const body = objects[id] ?? "";
    offsets[id] = output.length;
    output += `${id} 0 obj\n${body}\nendobj\n`;
  }
  const xrefOffset = output.length;
  output += `xref\n0 ${objects.length}\n`;
  output += "0000000000 65535 f \n";
  for (let id = 1; id < objects.length; id += 1) {
    output += `${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return new TextEncoder().encode(output);
}
