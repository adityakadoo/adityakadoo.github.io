import { parseCsv, type CsvTable } from './csv';

export type DType = 'int' | 'float' | 'bool' | 'str';
export type CellValue = string | number | boolean | null;

export interface DataFrame {
  columns: string[];
  dtypes: DType[];
  rows: CellValue[][];
  truncated?: number;
}

export interface ColumnDescribe {
  column: string;
  dtype: DType;
  count: number;
  nunique: number;
  top?: string;
  mean?: number;
  std?: number;
  min?: number;
  q25?: number;
  q50?: number;
  q75?: number;
  max?: number;
}

export const MAX_EMBED_ROWS = 5000;
export const SNAPSHOT_ROWS = 50;

const WRAP_KEYS = new Set(['caption', 'poster', 'src', 'kind']);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function isTabular(value: unknown): value is Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((row) => isRecord(row));
}

function inferCell(value: unknown): DType | 'null' {
  if (value == null) return 'null';
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'str';
    return Number.isInteger(value) ? 'int' : 'float';
  }
  const s = String(value).trim();
  if (s === '') return 'null';
  if (/^(true|false)$/i.test(s)) return 'bool';
  if (/^[+-]?\d+$/.test(s)) return 'int';
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return 'float';
  return 'str';
}

function columnDtype(values: unknown[]): DType {
  const types = new Set<DType>();
  for (const value of values) {
    const t = inferCell(value);
    if (t !== 'null') types.add(t);
  }
  if (types.size === 0) return 'str';
  if (types.has('str')) return 'str';
  if (types.has('bool') && (types.has('int') || types.has('float'))) return 'str';
  if (types.has('float')) return 'float';
  if (types.has('int')) return 'int';
  if (types.has('bool')) return 'bool';
  return 'str';
}

function coerce(value: unknown, dtype: DType): CellValue {
  if (value == null) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  if (dtype === 'bool') {
    if (typeof value === 'boolean') return value;
    const s = String(value).trim().toLowerCase();
    if (s === 'true' || s === '1') return true;
    if (s === 'false' || s === '0') return false;
    return String(value);
  }
  if (dtype === 'int' || dtype === 'float') {
    const n = typeof value === 'number' ? value : Number(String(value).trim());
    return Number.isFinite(n) ? n : String(value);
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function formatCell(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    if (Number.isInteger(value)) return String(value);
    const rounded = Math.round(value * 1e6) / 1e6;
    return String(rounded);
  }
  return String(value);
}

function uniqueColumns(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((raw, i) => {
    const base = raw.trim() || `col_${i}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}_${n}`;
  });
}

export function normalizeFrame(columns: string[], rawRows: unknown[][], limit = MAX_EMBED_ROWS): DataFrame {
  const cols = uniqueColumns(columns.length ? columns : rawRows[0]?.map((_, i) => `col_${i}`) ?? []);
  const truncated = rawRows.length > limit ? rawRows.length : undefined;
  const sliced = rawRows.slice(0, limit).map((row) => {
    const next = Array.isArray(row) ? row.slice(0, cols.length) : [];
    while (next.length < cols.length) next.push(null);
    return next;
  });
  const dtypes = cols.map((_, c) => columnDtype(sliced.map((row) => row[c])));
  const rows = sliced.map((row) => row.map((cell, c) => coerce(cell, dtypes[c])));
  return { columns: cols, dtypes, rows, truncated };
}

export function frameFromCsvTable(table: CsvTable, limit = MAX_EMBED_ROWS): DataFrame {
  return normalizeFrame(table.headers, table.rows, limit);
}

export function frameFromCsv(text: string, limit = MAX_EMBED_ROWS): DataFrame {
  return frameFromCsvTable(parseCsv(text), limit);
}

export function frameFromObjects(records: Record<string, unknown>[], limit = MAX_EMBED_ROWS): DataFrame {
  const colSet = new Set<string>();
  for (const rec of records) {
    for (const key of Object.keys(rec)) colSet.add(key);
  }
  const columns = [...colSet];
  const rows = records.map((rec) => columns.map((c) => rec[c]));
  return normalizeFrame(columns, rows, limit);
}

export function frameFromSpec(spec: Record<string, unknown>, limit = MAX_EMBED_ROWS): DataFrame | null {
  if (Array.isArray(spec.columns) && Array.isArray(spec.rows)) {
    const columns = spec.columns.map(String);
    const rows = spec.rows.map((row) => {
      if (Array.isArray(row)) return row;
      if (isRecord(row)) return columns.map((c) => row[c]);
      return [row];
    });
    return normalizeFrame(columns, rows, limit);
  }
  if (Array.isArray(spec.rows) && spec.rows[0] && isRecord(spec.rows[0])) {
    return frameFromObjects(spec.rows as Record<string, unknown>[], limit);
  }
  return null;
}

export function jsonDataOf(spec: Record<string, unknown>, json: unknown): unknown {
  if (Array.isArray(json)) return json;
  if (spec.data !== undefined) return spec.data;
  if (spec.tree !== undefined) return spec.tree;
  if (isRecord(json)) {
    const stripped: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(json)) {
      if (WRAP_KEYS.has(key)) continue;
      stripped[key] = val;
    }
    if (Object.keys(stripped).length > 0) return stripped;
  }
  return {};
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] * (hi - pos) + sorted[hi] * (pos - lo);
}

export function describeFrame(frame: DataFrame): ColumnDescribe[] {
  return frame.columns.map((column, c) => {
    const dtype = frame.dtypes[c];
    const values = frame.rows.map((row) => row[c]).filter((v) => v != null);
    const counts = new Map<string, number>();
    for (const v of values) {
      const key = formatCell(v);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let top: string | undefined;
    let topN = 0;
    for (const [key, n] of counts) {
      if (n > topN) {
        top = key;
        topN = n;
      }
    }
    const desc: ColumnDescribe = {
      column,
      dtype,
      count: values.length,
      nunique: counts.size,
      top,
    };
    if (dtype === 'int' || dtype === 'float') {
      const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
      if (nums.length > 0) {
        const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
        const variance = nums.reduce((a, n) => a + (n - mean) ** 2, 0) / nums.length;
        desc.mean = mean;
        desc.std = Math.sqrt(variance);
        desc.min = nums[0];
        desc.q25 = quantile(nums, 0.25);
        desc.q50 = quantile(nums, 0.5);
        desc.q75 = quantile(nums, 0.75);
        desc.max = nums[nums.length - 1];
      }
    }
    return desc;
  });
}

export function payloadJson(frame: DataFrame): string {
  return JSON.stringify({
    columns: frame.columns,
    dtypes: frame.dtypes,
    rows: frame.rows,
    truncated: frame.truncated,
  }).replaceAll('<', '\\u003c');
}
