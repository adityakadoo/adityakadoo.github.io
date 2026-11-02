import katex from 'katex';
import { escapeHtml } from '../html';
import { alignSteps, splitEnv, wrapPieces, type MorphPiece } from './align';
import { groupRows, parseDerivation, stripMorphMarkup, type DerivationStep } from './parse';
import { speakChange, speakRow } from './speech';

const KATEX_TRUST = (ctx: { command: string }) => ctx.command === '\\htmlClass';

const KATEX_MORPH = {
  displayMode: true,
  throwOnError: false,
  strict: false as const,
  trust: KATEX_TRUST,
  output: 'html' as const,
};

const KATEX_KEPT = {
  displayMode: true,
  throwOnError: false,
  strict: false as const,
  trust: KATEX_TRUST,
};

export interface DerivationHop {
  fromHtml: string;
  toHtml: string;
  change: string;
  reverseChange: string;
  fromPieces: MorphPiece[];
  toPieces: MorphPiece[];
}

export interface CompiledRow {
  index: number;
  irId: string;
  stepId: string;
  keepTex: string;
  keptHtml: string;
  hops: DerivationHop[];
  speech: string;
  changeSpeech: string;
  chunks: string[];
}

export interface CompiledDerivation {
  caption: string;
  html: string;
  rows: CompiledRow[];
}

function renderKatex(tex: string, morph: boolean): string {
  const plain = stripMorphMarkup(tex);
  if (!plain.trim()) return '';
  try {
    return katex.renderToString(tex, morph ? KATEX_MORPH : KATEX_KEPT);
  } catch {
    return `<span class="katex-error">${escapeHtml(plain)}</span>`;
  }
}

function wrapStep(step: DerivationStep, pieces: MorphPiece[]): string {
  const { env } = splitEnv(step.tex);
  return wrapPieces(pieces, env);
}

function hopsFor(keyframes: DerivationStep[]): DerivationHop[] {
  const hops: DerivationHop[] = [];
  for (let i = 0; i < keyframes.length - 1; i++) {
    const from = keyframes[i];
    const to = keyframes[i + 1];
    const aligned = alignSteps(from.tex, to.tex);
    const fromWrapped = wrapStep(from, aligned.from);
    const toWrapped = wrapStep(to, aligned.to);
    hops.push({
      fromHtml: renderKatex(fromWrapped, true),
      toHtml: renderKatex(toWrapped, true),
      change: speakChange(aligned.from, aligned.to, to.tex),
      reverseChange: speakChange(aligned.to, aligned.from, from.tex),
      fromPieces: aligned.from,
      toPieces: aligned.to,
    });
  }
  return hops;
}

export function compileDerivation(source: string, opts: { id: string; caption?: string }): CompiledDerivation {
  const parsed = parseDerivation(source, opts.caption ?? '');
  const rowSpecs = groupRows(parsed.steps);
  const total = rowSpecs.length;
  const rows: CompiledRow[] = rowSpecs.map((spec, index) => {
    const hops = hopsFor(spec.keyframes);
    const change = hops.map((hop) => hop.change.replace(/\.+$/, '')).filter(Boolean).join('. ') + (hops.length ? '.' : '');
    const spoken = speakRow({
      index,
      total,
      keepTex: spec.keep.tex,
      change,
      first: index === 0,
    });
    return {
      index,
      irId: `${opts.id}-row-${index}`,
      stepId: spec.keep.id,
      keepTex: spec.keep.tex,
      keptHtml: renderKatex(stripMorphMarkup(spec.keep.tex), false),
      hops,
      ...spoken,
    };
  });

  const stack = rows
    .map((row) => {
      const hops = row.hops
        .map(
          (hop) =>
            `<div class="derivation-hop" hidden data-change="${escapeHtml(hop.change)}" data-reverse="${escapeHtml(hop.reverseChange)}"><div class="derivation-from">${hop.fromHtml}</div><div class="derivation-to">${hop.toHtml}</div></div>`,
        )
        .join('');
      return `<div class="derivation-row" data-row="${row.index}" data-ir-id="${escapeHtml(row.irId)}" data-step-id="${escapeHtml(row.stepId)}" data-speech="${escapeHtml(row.speech)}" data-change="${escapeHtml(row.changeSpeech)}"><div class="derivation-hops">${hops}</div><div class="derivation-kept" aria-hidden="true">${row.keptHtml}</div><div class="derivation-stage" aria-hidden="true"></div></div>`;
    })
    .join('');

  const transcript = rows
    .map((row) => `<li id="${escapeHtml(row.irId)}-text">${escapeHtml(row.speech)}</li>`)
    .join('');

  const label = parsed.caption || 'Derivation';
  const html = `<div class="derivation-stack" role="region" aria-label="${escapeHtml(label)}"><p class="derivation-status visually-hidden" aria-live="polite" aria-atomic="true"></p>${stack}</div><ol class="derivation-transcript visually-hidden">${transcript}</ol>`;

  return { caption: parsed.caption, html, rows };
}
