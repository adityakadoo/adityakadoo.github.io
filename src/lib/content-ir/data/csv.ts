export interface CsvTable {
  headers: string[];
  rows: string[][];
}

function sniffDelimiter(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const tabs = (first.match(/\t/g) ?? []).length;
  const commas = (first.match(/,/g) ?? []).length;
  return tabs > commas ? '\t' : ',';
}

/** RFC 4180-ish CSV/TSV parse. Empty lines are skipped. */
export function parseCsv(text: string, delimiter?: string): CsvTable {
  const delim = delimiter ?? sniffDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  const pushField = () => {
    row.push(field);
    field = '';
  };

  const pushRow = () => {
    const blank = row.length === 0 || (row.length === 1 && row[0] === '');
    if (!blank) rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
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
    if (c === delim) {
      pushField();
      i += 1;
      continue;
    }
    if (c === '\n') {
      pushField();
      pushRow();
      i += 1;
      continue;
    }
    if (c === '\r') {
      i += 1;
      continue;
    }
    field += c;
    i += 1;
  }

  pushField();
  if (row.length > 1 || row[0] !== '') pushRow();

  if (rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0].map((h, i) => h.trim() || `col_${i}`);
  const width = headers.length;
  const body = rows.slice(1).map((r) => {
    const next = r.slice(0, width);
    while (next.length < width) next.push('');
    return next;
  });
  return { headers, rows: body };
}

export function looksLikeCsv(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return false;
  const first = trimmed.split(/\r?\n/, 1)[0] ?? '';
  return first.includes(',') || first.includes('\t');
}

export function toCsv(columns: string[], rows: unknown[][]): string {
  const esc = (value: unknown) => {
    const s = value == null ? '' : String(value);
    if (/[",\n\r]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
    return s;
  };
  const lines = [columns.map(esc).join(',')];
  for (const row of rows) lines.push(row.map(esc).join(','));
  return lines.join('\n');
}
