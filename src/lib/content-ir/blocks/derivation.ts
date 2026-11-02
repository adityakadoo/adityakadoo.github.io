import { cardVisual } from '../visuals';
import type { BlockAdapter, Frame, Visual } from '../types';
import { compileDerivation } from '../derivation/compile';
import { parseDerivation } from '../derivation/parse';
import { speakPlain } from '../derivation/speech';

function compiled(block: { id: string; props: Record<string, unknown>; caption?: string }) {
  return compileDerivation(String(block.props.source ?? ''), {
    id: block.id,
    caption: block.caption || String(block.props.caption ?? ''),
  });
}

export const derivationAdapter: BlockAdapter = {
  name: 'derivation',
  category: 3,
  langs: ['derivation'],
  parse(input) {
    const parsed = parseDerivation(input.value, input.attributes.caption ?? '');
    return {
      props: { source: input.value, caption: parsed.caption, ...input.attributes },
      caption: parsed.caption || input.attributes.caption,
    };
  },
  html(block) {
    return compiled(block).html;
  },
  caption(block) {
    return block.caption || compiled(block).caption || 'A mathematical derivation.';
  },
  visual(block): Visual {
    const rows = compiled(block).rows;
    const text = rows.map((row) => speakPlain(row.keepTex)).join(' then ') || derivationAdapter.caption(block);
    return cardVisual(text, { kicker: 'derivation' });
  },
  frames(block): Frame[] {
    const rows = compiled(block).rows;
    if (!rows.length) return [];
    return rows.map((row, i) => ({
      t: rows.length === 1 ? 0 : i / (rows.length - 1),
      label: row.stepId,
      visual: cardVisual(speakPlain(row.keepTex), { kicker: `step ${i + 1}` }),
    }));
  },
  fallback: (block) => derivationAdapter.caption(block),
};
