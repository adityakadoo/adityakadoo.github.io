import { speakTeX, speakTeXChunks } from '../math-speech';
import type { MorphPiece } from './align';
import { stripMorphMarkup } from './parse';

export function speakPlain(tex: string): string {
  const cleaned = stripMorphMarkup(tex)
    .replace(/\\begin\{[A-Za-z*]+\}/g, '')
    .replace(/\\end\{[A-Za-z*]+\}/g, '')
    .replace(/\\\\/g, ', ')
    .replace(/&/g, '');
  return speakTeX(cleaned);
}

export function speakPlainChunks(tex: string): string[] {
  const cleaned = stripMorphMarkup(tex)
    .replace(/\\begin\{[A-Za-z*]+\}/g, '')
    .replace(/\\end\{[A-Za-z*]+\}/g, '')
    .replace(/\\\\/g, ', ')
    .replace(/&/g, '');
  return speakTeXChunks(cleaned);
}

function piecePairs(from: MorphPiece[], to: MorphPiece[]): Array<{ from?: MorphPiece; to?: MorphPiece }> {
  const byId = new Map<string, { from?: MorphPiece; to?: MorphPiece }>();
  const order: string[] = [];
  const add = (piece: MorphPiece, side: 'from' | 'to') => {
    if (!piece.morphId || piece.role === 'struct') return;
    let rec = byId.get(piece.morphId);
    if (!rec) {
      rec = {};
      byId.set(piece.morphId, rec);
      order.push(piece.morphId);
    }
    rec[side] = piece;
  };
  for (const p of from) add(p, 'from');
  for (const p of to) add(p, 'to');
  return order.map((id) => byId.get(id)!);
}

function isNoise(tex: string): boolean {
  return /^(=|\+|-|\\cdot|\\times|,|\\,)$/.test(tex.trim());
}

/** One sentence describing what changed between two aligned steps. */
export function speakChange(from: MorphPiece[], to: MorphPiece[], toTex: string): string {
  const parts: string[] = [];
  for (const pair of piecePairs(from, to)) {
    const a = pair.from;
    const b = pair.to;
    if (a && b && (a.role === 'replace' || b.role === 'replace' || a.tex.replace(/\s+/g, '') !== b.tex.replace(/\s+/g, ''))) {
      const left = speakTeX(a.tex);
      const right = speakTeX(b.tex);
      if (left && right && left !== right) parts.push(`${left} became ${right}`);
    } else if (!a && b && b.role === 'enter' && !isNoise(b.tex)) {
      const right = speakTeX(b.tex);
      if (right) parts.push(`introduced ${right}`);
    }
  }
  if (parts.length) {
    const unique = [...new Set(parts)];
    return unique.join(', and ') + '.';
  }
  return `The equation became ${speakPlain(toTex)}.`;
}

export function speakRow(opts: {
  index: number;
  total: number;
  keepTex: string;
  change: string;
  first: boolean;
}): { speech: string; changeSpeech: string; chunks: string[] } {
  const changeSpeech = opts.first ? `Starting equations. ${speakPlain(opts.keepTex)}` : opts.change;
  const speech = changeSpeech.replace(/\s+/g, ' ').trim();
  const chunks = opts.first ? speakPlainChunks(opts.keepTex) : speech.split(/\s+/).filter(Boolean);
  return { speech, changeSpeech, chunks };
}
