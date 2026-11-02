export interface DerivationStep {
  index: number;
  id: string;
  keep: boolean;
  /** Display TeX, still including optional \morph{id}{...} markup. */
  tex: string;
  raw: string;
}

export interface ParsedDerivation {
  caption: string;
  steps: DerivationStep[];
}

export interface ExplicitGroup {
  start: number;
  end: number;
  id: string;
  inner: string;
}

const MARK = /^\s*(=>|~>|~)\s*(?:\[([^\]]+)\])?\s*(.*)$/;
const JSON_STEP = /^\s*\{/;
const REPLACE_LINE = /^replace\s+(.+?)\s+with\s+(.+)$/i;

function starToCdot(tex: string): string {
  return tex.replace(/(?<![\\^_])\*(?!\*)/g, '\\cdot ');
}

function slugId(raw: string, fallback: string): string {
  const s = raw.trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}

function readBraceGroup(s: string, i: number): { inner: string; end: number } | null {
  if (s[i] !== '{') return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') {
      j += 1;
      continue;
    }
    if (s[j] === '{') depth += 1;
    else if (s[j] === '}') {
      depth -= 1;
      if (depth === 0) return { inner: s.slice(i + 1, j), end: j + 1 };
    }
  }
  return null;
}

/** Groups marked with `\morph{id}{tex}` or `{{tex}}#id` — never `_id`, so TeX subscripts stay intact. */
export function nextExplicitGroup(src: string, from = 0): ExplicitGroup | null {
  for (let i = from; i < src.length; i++) {
    if (src.startsWith('\\morph', i) && (i === 0 || !/[A-Za-z]/.test(src[i - 1] ?? ''))) {
      const idG = readBraceGroup(src, i + 6);
      if (!idG) continue;
      const bodyG = readBraceGroup(src, idG.end);
      if (!bodyG) continue;
      const id = idG.inner.trim();
      if (id) return { start: i, end: bodyG.end, id, inner: bodyG.inner };
    }
    if (src.startsWith('{{', i)) {
      const close = src.indexOf('}}', i + 2);
      if (close < 0) continue;
      let end = close + 2;
      let id = '';
      if (src[end] === '#') {
        if (src[end + 1] === '{') {
          const g = readBraceGroup(src, end + 1);
          if (g) {
            id = g.inner.trim();
            end = g.end;
          }
        } else {
          const m = src.slice(end + 1).match(/^[A-Za-z0-9-]+/);
          if (m) {
            id = m[0];
            end = end + 1 + m[0].length;
          }
        }
      }
      return { start: i, end, id, inner: src.slice(i + 2, close) };
    }
  }
  return null;
}

export function stripMorphMarkup(tex: string): string {
  let out = '';
  let i = 0;
  while (i < tex.length) {
    const g = nextExplicitGroup(tex, i);
    if (!g) {
      out += tex.slice(i);
      break;
    }
    out += tex.slice(i, g.start) + g.inner;
    i = g.end;
  }
  return out.replace(/\{\{([\s\S]*?)\}\}(?:_\{[A-Za-z0-9-]+\}|_[A-Za-z0-9-]+)/g, '$1');
}

function morphOnlyPatches(line: string): Map<string, string> | null {
  const patches = new Map<string, string>();
  let i = 0;
  const src = line.trim();
  if (!src.startsWith('\\morph') && !src.startsWith('{{')) return null;
  while (i < src.length) {
    while (/\s/.test(src[i] ?? '')) i += 1;
    if (i >= src.length) break;
    const g = nextExplicitGroup(src, i);
    if (!g || g.start !== i || !g.id) return null;
    patches.set(g.id, g.inner);
    i = g.end;
  }
  return patches.size ? patches : null;
}

function applyMorphPatches(prevTex: string, patches: Map<string, string>): string | null {
  let out = '';
  let i = 0;
  let hit = false;
  while (i < prevTex.length) {
    const g = nextExplicitGroup(prevTex, i);
    if (!g) {
      out += prevTex.slice(i);
      break;
    }
    out += prevTex.slice(i, g.start);
    const next = g.id && patches.has(g.id) ? patches.get(g.id)! : g.inner;
    if (g.id && patches.has(g.id)) hit = true;
    out += g.id ? `\\morph{${g.id}}{${next}}` : next;
    i = g.end;
  }
  return hit ? out : null;
}

function applyReplace(prevTex: string, from: string, to: string): string | null {
  const base = stripMorphMarkup(prevTex);
  if (!base.includes(from)) return null;
  return base.replace(from, to);
}

function expandLine(raw: string, prev?: DerivationStep): string {
  const line = raw.trim();
  if (prev) {
    const repl = line.match(REPLACE_LINE);
    if (repl) {
      const spliced = applyReplace(prev.tex, repl[1].trim(), repl[2].trim());
      if (spliced) return spliced.includes('\\begin') ? spliced : toDisplayTex(spliced);
    }
    const patches = morphOnlyPatches(line);
    if (patches) {
      const patched = applyMorphPatches(prev.tex, patches);
      if (patched) return patched;
    }
  }
  return toDisplayTex(line);
}

/** Turn `;` or newlines into an aligned environment when there are multiple rows. */
export function toDisplayTex(tex: string): string {
  const convenienced = starToCdot(tex).replace(/\r\n/g, '\n').trim();
  if (!convenienced) return '';
  if (/\\begin\s*\{/.test(convenienced)) return convenienced;

  const splitRows = (raw: string, sep: string) =>
    raw
      .split(sep)
      .map((row) => row.trim())
      .filter(Boolean)
      .map(alignAtEquals);

  if (convenienced.includes(';') && !convenienced.includes('\n')) {
    const rows = splitRows(convenienced, ';');
    if (rows.length > 1) return `\\begin{aligned}${rows.join(' \\\\ ')}\\end{aligned}`;
  }

  const lines = convenienced
    .split('\n')
    .map((row) => row.trim())
    .filter(Boolean);
  if (lines.length > 1) {
    return `\\begin{aligned}${lines.map(alignAtEquals).join(' \\\\ ')}\\end{aligned}`;
  }
  return convenienced;
}

function alignAtEquals(row: string): string {
  if (row.includes('&')) return row;
  const eq = row.search(/(?<![<>!])=(?!=)/);
  if (eq <= 0) return row;
  return `${row.slice(0, eq).trim()} &= ${row.slice(eq + 1).trim()}`;
}

function fromJson(value: unknown): ParsedDerivation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const rawSteps = rec.steps;
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) return null;
  const steps: DerivationStep[] = [];
  for (const item of rawSteps) {
    if (typeof item === 'string') {
      const index = steps.length;
      steps.push({
        index,
        id: `step-${index}`,
        keep: index === 0 || index === rawSteps.length - 1,
        tex: expandLine(item, steps[index - 1]),
        raw: item,
      });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const raw = String(row.tex ?? row.math ?? '');
    if (!raw.trim()) continue;
    const index = steps.length;
    const keep =
      row.keep == null ? true : row.keep === true || row.keep === 'true' || row.keep === 'keep';
    steps.push({
      index,
      id: slugId(String(row.id ?? ''), `step-${index}`),
      keep,
      tex: expandLine(raw, steps[index - 1]),
      raw,
    });
  }
  if (!steps.length) return null;
  steps[0].keep = true;
  return { caption: String(rec.caption ?? ''), steps };
}

function fromLines(source: string): ParsedDerivation {
  const steps: DerivationStep[] = [];
  let current: { keep: boolean; id?: string; lines: string[] } | null = null;

  const flush = () => {
    if (!current) return;
    const raw = current.lines.join('\n').trim();
    if (!raw) {
      current = null;
      return;
    }
    const index = steps.length;
    steps.push({
      index,
      id: slugId(current.id ?? '', `step-${index}`),
      keep: current.keep,
      tex: expandLine(raw, steps[index - 1]),
      raw,
    });
    current = null;
  };

  for (const line of source.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const marked = trimmed.match(MARK);
    if (marked) {
      flush();
      const keep = marked[1] === '=>';
      const rest = marked[3] ?? '';
      current = { keep, id: marked[2], lines: rest ? [rest] : [] };
      continue;
    }
    if (!current) current = { keep: true, lines: [trimmed] };
    else current.lines.push(trimmed);
  }
  flush();
  if (steps.length) steps[0].keep = true;
  return { caption: '', steps };
}

export function parseDerivation(source: string, caption = ''): ParsedDerivation {
  const trimmed = source.trim();
  let parsed: ParsedDerivation | null = null;
  if (trimmed.startsWith('{') && JSON_STEP.test(trimmed)) {
    try {
      parsed = fromJson(JSON.parse(trimmed) as unknown);
    } catch {
      parsed = null;
    }
  }
  const out = parsed ?? fromLines(source);
  if (caption) out.caption = caption;
  return out;
}

export interface DerivationRowSpec {
  index: number;
  keep: DerivationStep;
  /** Keyframes from the previous kept equation through transients to this keep. */
  keyframes: DerivationStep[];
}

/** Group transients onto the following kept step. */
export function groupRows(steps: DerivationStep[]): DerivationRowSpec[] {
  const rows: DerivationRowSpec[] = [];
  let pending: DerivationStep[] = [];
  let prevKeep: DerivationStep | undefined;
  for (const step of steps) {
    if (!step.keep) {
      pending.push(step);
      continue;
    }
    const keyframes: DerivationStep[] = [];
    if (prevKeep) keyframes.push(prevKeep);
    keyframes.push(...pending, step);
    rows.push({ index: rows.length, keep: step, keyframes });
    pending = [];
    prevKeep = step;
  }
  if (pending.length && rows.length) {
    const last = rows[rows.length - 1];
    last.keyframes = [...last.keyframes, ...pending];
  } else if (pending.length) {
    const keep = { ...pending[pending.length - 1], keep: true };
    rows.push({ index: 0, keep, keyframes: pending });
  }
  return rows;
}
