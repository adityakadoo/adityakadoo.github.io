import { nextExplicitGroup } from './parse';

export type MorphRole = 'keep' | 'replace' | 'exit' | 'enter' | 'struct';

export interface TexToken {
  tex: string;
  explicitId?: string;
  struct?: boolean;
}

export interface MorphPiece {
  morphId: string | null;
  tex: string;
  role: MorphRole;
}

const REL = new Set([
  '=',
  '\\eq',
  '\\neq',
  '\\ne',
  '\\leq',
  '\\geq',
  '\\le',
  '\\ge',
  '\\lt',
  '\\gt',
  '\\to',
  '\\rightarrow',
  '\\leftarrow',
  '\\in',
  '\\subset',
  '\\subseteq',
  '\\approx',
  '\\equiv',
  '\\sim',
  '\\simeq',
  '\\mapsto',
  '\\implies',
  '\\iff',
  '\\Rightarrow',
  '\\Leftrightarrow',
]);

const BIN = new Set(['+', '-', '\\cdot', '\\times', '\\pm', '\\mp', '\\cap', '\\cup', '\\oplus', '\\otimes', '*']);

export function classifyTex(tex: string): 'bin' | 'rel' | 'ord' {
  const t = tex.trim();
  if (REL.has(t)) return 'rel';
  if (BIN.has(t)) return 'bin';
  return 'ord';
}

export function splitEnv(tex: string): { env: string | null; body: string } {
  const m = tex.trim().match(/^\\begin\{([A-Za-z*]+)\}([\s\S]*)\\end\{\1\}$/);
  if (m) return { env: m[1], body: m[2] };
  return { env: null, body: tex };
}

function matchingGroup(s: string, i: number): number {
  const open = s[i];
  const close = open === '{' ? '}' : open === '(' ? ')' : open === '[' ? ']' : '';
  if (!close) return i;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') {
      j += 1;
      continue;
    }
    if (s[j] === open) depth += 1;
    else if (s[j] === close) {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return s.length - 1;
}

function skipCommandArgs(s: string, i: number): number {
  let end = i;
  while (end < s.length && (s[end] === '[' || s[end] === '{')) {
    const close = matchingGroup(s, end);
    end = close + 1;
  }
  return end;
}

function tokenizeRaw(s: string): TexToken[] {
  const tokens: TexToken[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '&') {
      tokens.push({ tex: '&', struct: true });
      i += 1;
      continue;
    }
    if (s.startsWith('\\\\', i) && !/^[a-zA-Z]/.test(s[i + 2] ?? '')) {
      tokens.push({ tex: '\\\\', struct: true });
      i += 2;
      continue;
    }
    if (ch === '\\') {
      if (s.startsWith('\\begin{', i)) {
        const nameM = s.slice(i).match(/^\\begin\{([A-Za-z*]+)\}/);
        if (nameM) {
          const endTag = `\\end{${nameM[1]}}`;
          const end = s.indexOf(endTag, i);
          if (end !== -1) {
            tokens.push({ tex: s.slice(i, end + endTag.length) });
            i = end + endTag.length;
            continue;
          }
        }
      }
      if (s.startsWith('\\left', i)) {
        let depth = 1;
        let j = i + 5;
        if (s[j] === '\\') {
          const cmd = s.slice(j).match(/^\\(?:[a-zA-Z]+|.)/);
          j += cmd ? cmd[0].length : 1;
        } else j += 1;
        while (j < s.length) {
          if (s.startsWith('\\left', j)) {
            depth += 1;
            j += 5;
            continue;
          }
          if (s.startsWith('\\right', j)) {
            depth -= 1;
            j += 6;
            if (s[j] === '\\') {
              const cmd = s.slice(j).match(/^\\(?:[a-zA-Z]+|.)/);
              j += cmd ? cmd[0].length : 1;
            } else j += 1;
            if (depth === 0) {
              tokens.push({ tex: s.slice(i, j) });
              i = j;
              break;
            }
            continue;
          }
          j += 1;
        }
        if (i < j && depth === 0) continue;
      }
      const cmd = s.slice(i).match(/^\\(?:[a-zA-Z]+\*?|.)/);
      if (!cmd) {
        i += 1;
        continue;
      }
      let end = i + cmd[0].length;
      end = skipCommandArgs(s, end);
      tokens.push({ tex: s.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === '(') {
      const end = matchingGroup(s, i);
      tokens.push({ tex: s.slice(i, end + 1) });
      i = end + 1;
      continue;
    }
    if (ch === '{') {
      const end = matchingGroup(s, i);
      tokens.push({ tex: s.slice(i, end + 1) });
      i = end + 1;
      continue;
    }
    if (/\d/.test(ch)) {
      const m = s.slice(i).match(/^\d+(?:\.\d+)?/);
      tokens.push({ tex: m?.[0] ?? ch });
      i += m?.[0].length ?? 1;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      tokens.push({ tex: ch });
      i += 1;
      continue;
    }
    if (s.startsWith(':=', i) || s.startsWith('<=', i) || s.startsWith('>=', i) || s.startsWith('!=', i)) {
      tokens.push({ tex: s.slice(i, i + 2) });
      i += 2;
      continue;
    }
    tokens.push({ tex: ch });
    i += 1;
  }
  return tokens;
}

export function tokenizeTex(tex: string): TexToken[] {
  const { body } = splitEnv(tex);
  const tokens: TexToken[] = [];
  let last = 0;
  const src = body;
  let g = nextExplicitGroup(src, 0);
  while (g) {
    if (g.start > last) tokens.push(...tokenizeRaw(src.slice(last, g.start)));
    tokens.push({ tex: g.inner, explicitId: g.id || undefined });
    last = g.end;
    g = nextExplicitGroup(src, last);
  }
  if (last < src.length) tokens.push(...tokenizeRaw(src.slice(last)));
  return tokens.filter((t) => t.tex.length > 0);
}

function normalize(tex: string): string {
  return tex.replace(/\s+/g, '').replace(/\\cdot/g, '*');
}

interface Item {
  i: number;
  token: TexToken;
  norm: string;
}

function lcsPairs(a: Item[], b: Item[]): Array<{ ai: number; bi: number }> {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (!a[i - 1].token.struct && !b[j - 1].token.struct && a[i - 1].norm === b[j - 1].norm) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else if (a[i - 1].token.struct && b[j - 1].token.struct && a[i - 1].norm === b[j - 1].norm) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }
  const pairs: Array<{ ai: number; bi: number }> = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    if (
      dp[i][j] === dp[i - 1][j - 1] + 1 &&
      a[i - 1].norm === b[j - 1].norm &&
      Boolean(a[i - 1].token.struct) === Boolean(b[j - 1].token.struct)
    ) {
      pairs.push({ ai: a[i - 1].i, bi: b[j - 1].i });
      i -= 1;
      j -= 1;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) i -= 1;
    else j -= 1;
  }
  pairs.reverse();
  return pairs;
}

function joinRun(tokens: TexToken[], from: number, to: number): string {
  return tokens.slice(from, to).map((t) => t.tex).join('');
}

/**
 * Align two TeX strings into morph pieces with shared ids on matched/replaced groups.
 */
export function alignSteps(fromTex: string, toTex: string): { from: MorphPiece[]; to: MorphPiece[] } {
  const aTok = tokenizeTex(fromTex);
  const bTok = tokenizeTex(toTex);
  const a: Item[] = aTok.map((token, i) => ({ i, token, norm: normalize(token.tex) }));
  const b: Item[] = bTok.map((token, i) => ({ i, token, norm: normalize(token.tex) }));

  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const equal = new Map<number, number>();

  const bById = new Map<string, number[]>();
  for (const item of b) {
    const id = item.token.explicitId;
    if (!id) continue;
    const list = bById.get(id) ?? [];
    list.push(item.i);
    bById.set(id, list);
  }
  for (const item of a) {
    const id = item.token.explicitId;
    if (!id) continue;
    const candidates = (bById.get(id) ?? []).filter((j) => !usedB.has(j));
    const j = candidates[0];
    if (j == null) continue;
    usedA.add(item.i);
    usedB.add(j);
    equal.set(item.i, j);
  }

  const aRest = a.filter((x) => !usedA.has(x.i));
  const bRest = b.filter((x) => !usedB.has(x.i));
  for (const pair of lcsPairs(aRest, bRest)) {
    usedA.add(pair.ai);
    usedB.add(pair.bi);
    equal.set(pair.ai, pair.bi);
  }

  const matches = [...equal.entries()].sort((x, y) => x[0] - y[0]);
  const replaceA = new Map<number, number>();
  const replaceB = new Map<number, number>();
  let slot = 0;

  const anchorsA = [-1, ...matches.map((m) => m[0]), aTok.length];
  const anchorsB = [-1, ...matches.map((m) => m[1]), bTok.length];
  for (let k = 0; k < anchorsA.length - 1; k++) {
    const a0 = anchorsA[k] + 1;
    const a1 = anchorsA[k + 1];
    const b0 = anchorsB[k] + 1;
    const b1 = anchorsB[k + 1];
    const aGap = [];
    const bGap = [];
    for (let i = a0; i < a1; i++) if (!usedA.has(i) && !aTok[i].struct) aGap.push(i);
    for (let j = b0; j < b1; j++) if (!usedB.has(j) && !bTok[j].struct) bGap.push(j);
    if (aGap.length && bGap.length) {
      slot += 1;
      for (const i of aGap) replaceA.set(i, slot);
      for (const j of bGap) replaceB.set(j, slot);
    }
  }

  let nextId = 0;
  const idForEqual = new Map<number, string>();
  const idForReplace = new Map<number, string>();
  const from: MorphPiece[] = [];
  const to: MorphPiece[] = [];

  const takeId = () => {
    nextId += 1;
    return `m${nextId}`;
  };

  const emitSide = (
    tokens: TexToken[],
    used: Set<number>,
    equalFrom: boolean,
    replace: Map<number, number>,
    out: MorphPiece[],
  ) => {
    let i = 0;
    while (i < tokens.length) {
      const tok = tokens[i];
      if (tok.struct) {
        out.push({ morphId: null, tex: tok.tex, role: 'struct' });
        i += 1;
        continue;
      }
      if (equalFrom && equal.has(i)) {
        const j = equal.get(i)!;
        let id = idForEqual.get(i);
        if (!id) {
          id = tok.explicitId ? `x-${tok.explicitId}` : takeId();
          idForEqual.set(i, id);
          idForEqual.set(j, id);
        }
        const other = bTok[j];
        const role: MorphRole = normalize(tok.tex) === normalize(other?.tex ?? tok.tex) ? 'keep' : 'replace';
        out.push({ morphId: id, tex: tok.tex, role });
        i += 1;
        continue;
      }
      if (!equalFrom) {
        const aIndex = [...equal.entries()].find(([, bi]) => bi === i)?.[0];
        if (aIndex != null) {
          let id = idForEqual.get(aIndex);
          if (!id) {
            id = tok.explicitId ? `x-${tok.explicitId}` : takeId();
            idForEqual.set(aIndex, id);
          }
          const other = aTok[aIndex];
          const role: MorphRole = normalize(tok.tex) === normalize(other?.tex ?? tok.tex) ? 'keep' : 'replace';
          out.push({ morphId: id, tex: tok.tex, role });
          i += 1;
          continue;
        }
      }
      const slotId = replace.get(i);
      if (slotId != null) {
        let end = i + 1;
        while (end < tokens.length && replace.get(end) === slotId) end += 1;
        let id = idForReplace.get(slotId);
        if (!id) {
          id = takeId();
          idForReplace.set(slotId, id);
        }
        out.push({ morphId: id, tex: joinRun(tokens, i, end), role: 'replace' });
        i = end;
        continue;
      }
      if (!used.has(i)) {
        const role: MorphRole = equalFrom ? 'exit' : 'enter';
        out.push({ morphId: takeId(), tex: tok.tex, role });
        i += 1;
        continue;
      }
      i += 1;
    }
  };

  emitSide(aTok, usedA, true, replaceA, from);
  emitSide(bTok, usedB, false, replaceB, to);
  return { from, to };
}

export function wrapPieces(pieces: MorphPiece[], env: string | null): string {
  const body = pieces
    .map((p) => {
      if (p.role === 'struct' || !p.morphId) return p.tex;
      const cls = `d-morph d-morph-${p.morphId} d-morph-${p.role}`;
      const wrapped = `\\htmlClass{${cls}}{${p.tex}}`;
      const kind = classifyTex(p.tex);
      if (kind === 'bin') return `\\mathbin{${wrapped}}`;
      if (kind === 'rel') return `\\mathrel{${wrapped}}`;
      return wrapped;
    })
    .join('');
  if (env) return `\\begin{${env}}${body}\\end{${env}}`;
  return body;
}
