import { readFileSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';

export const DATA_ROOT = 'content-data';

export type LoadResult =
  | { ok: true; format: 'csv'; text: string; src: string }
  | { ok: true; format: 'json'; value: unknown; src: string }
  | { ok: false; error: string; src: string };

function publicDir(): string {
  return resolve(process.cwd(), 'public');
}

export function resolveDataPath(src: string): { ok: true; abs: string } | { ok: false; error: string } {
  const trimmed = src.trim();
  if (!trimmed) return { ok: false, error: 'Missing src' };
  const rel = trimmed.replace(/^\/+/, '');
  if (rel !== DATA_ROOT && !rel.startsWith(`${DATA_ROOT}/`)) {
    return { ok: false, error: `src must be under /${DATA_ROOT}/` };
  }
  if (rel.split(/[\\/]/).includes('..')) {
    return { ok: false, error: 'Invalid src path' };
  }
  const root = publicDir();
  const abs = resolve(root, rel);
  const fromRoot = relative(root, abs);
  if (!fromRoot || fromRoot.startsWith('..') || isAbsolute(fromRoot) || fromRoot.split(sep).includes('..')) {
    return { ok: false, error: 'Invalid src path' };
  }
  return { ok: true, abs };
}

export function loadDataFile(src: string): LoadResult {
  const resolved = resolveDataPath(src);
  if (!resolved.ok) return { ok: false, error: resolved.error, src };
  try {
    const text = readFileSync(resolved.abs, 'utf8');
    const ext = extname(resolved.abs).toLowerCase();
    if (ext === '.csv' || ext === '.tsv') {
      return { ok: true, format: 'csv', text, src };
    }
    if (ext === '.json') {
      try {
        return { ok: true, format: 'json', value: JSON.parse(text) as unknown, src };
      } catch {
        return { ok: false, error: `Invalid JSON in ${src}`, src };
      }
    }
    const trimmed = text.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return { ok: true, format: 'json', value: JSON.parse(text) as unknown, src };
      } catch {
        return { ok: false, error: `Could not parse ${src}`, src };
      }
    }
    return { ok: true, format: 'csv', text, src };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { ok: false, error: `File not found: ${src}`, src };
    return { ok: false, error: `Could not read ${src}`, src };
  }
}
