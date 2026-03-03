export type Row = Record<string, unknown>;

export function printTable(rows: Row[]): void {
  if (!rows.length) {
    console.log("(empty)");
    return;
  }

  const headers = Object.keys(rows[0]);
  const widths = headers.map((h) => h.length);

  for (const row of rows) {
    headers.forEach((h, i) => {
      const v = row[h];
      const s = v === null || v === undefined ? "" : String(v);
      widths[i] = Math.max(widths[i], s.length);
    });
  }

  const line = (cells: string[]) =>
    cells
      .map((c, i) => c.padEnd(widths[i]))
      .join("  ");

  console.log(line(headers));
  console.log(line(headers.map((_, i) => "-".repeat(widths[i]))));

  for (const row of rows) {
    const cells = headers.map((h) => {
      const v = row[h];
      return v === null || v === undefined ? "" : String(v);
    });
    console.log(line(cells));
  }
}

export function parsePsqlLike(output: string): Row[] {
  // db9 db sql output format can vary; we keep this conservative:
  // Expect header line, separator line, then rows separated by newlines.
  // If it doesn't match, return [] and just print raw output.
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length < 3) return [];

  // Find a header separator like: ----+-----+---- or ───
  const sepIndex = lines.findIndex((l) => /[-+]{3,}|[─]{3,}/.test(l));
  if (sepIndex <= 0 || sepIndex >= lines.length - 1) return [];

  const headerLine = lines[sepIndex - 1];
  const headers = headerLine
    .split("|")
    .map((h) => h.trim())
    .filter(Boolean);

  if (!headers.length) return [];

  const dataLines = lines.slice(sepIndex + 1);
  const rows: Row[] = [];

  for (const dl of dataLines) {
    if (/\(\d+ rows?\)/i.test(dl)) continue;
    const parts = dl.split("|").map((p) => p.trim());
    if (parts.length < headers.length) continue;
    const row: Row = {};
    headers.forEach((h, i) => {
      row[h] = parts[i] ?? "";
    });
    rows.push(row);
  }

  return rows;
}
