const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Escapes one CSV cell and neutralises spreadsheet formula injection by
 * prefixing a single quote when the value starts with a formula trigger.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (FORMULA_PREFIX.test(text) || /^\s+[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function toCsv(
  headers: string[],
  rows: Array<Array<unknown>>,
  options?: { bom?: boolean },
): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  const body = lines.join("\r\n");
  return `${options?.bom === false ? "" : "\uFEFF"}${body}\r\n`;
}
