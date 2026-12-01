/**
 * Minimal RFC4180-ish CSV parser. Pure, client- and server-safe: used in the
 * browser (the import wizard reads the file locally) and in the Server
 * Action that receives the text. Handles quoted fields (with embedded
 * commas, newlines and escaped quotes), \r\n and \n line endings, a leading
 * BOM, and blank trailing lines.
 */

export type CsvTable = { headers: string[]; rows: string[][] };

export function parseCsv(text: string): CsvTable {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const n = src.length;

  function pushField() {
    row.push(field);
    field = "";
  }
  function pushRow() {
    pushField();
    rows.push(row);
    row = [];
  }

  while (i < n) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += c;
      i += 1;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (c === ",") {
      pushField();
      i += 1;
      continue;
    }
    if (c === "\r") {
      i += 1;
      continue;
    }
    if (c === "\n") {
      pushRow();
      i += 1;
      continue;
    }
    field += c;
    i += 1;
  }
  // Final field/row, unless the file ended cleanly on a newline with nothing pending.
  if (field.length > 0 || row.length > 0) pushRow();

  const nonEmpty = rows.filter((r) => !(r.length === 1 && r[0] === ""));
  const [headers, ...body] = nonEmpty;
  return { headers: (headers ?? []).map((h) => h.trim()), rows: body };
}

/** Row as a header → value record, trimmed. Missing cells become "". */
export function rowToRecord(headers: string[], row: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((h, i) => {
    out[h] = (row[i] ?? "").trim();
  });
  return out;
}
