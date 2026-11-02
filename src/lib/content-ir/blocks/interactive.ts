import { looksLikeCsv } from '../data/csv';
import {
  frameFromCsv,
  frameFromObjects,
  frameFromSpec,
  isTabular,
  jsonDataOf,
  type DataFrame,
} from '../data/frame';
import { jsonViewHtml } from '../data/json-html';
import { loadDataFile } from '../data/load';
import { dataframeSnapshotHtml } from '../data/table-html';
import { escapeHtml } from '../html';
import { asRecord, asString, parseBlockBody, scalarProps } from '../parse-body';
import type { BlockAdapter, Visual } from '../types';
import { cardVisual } from '../visuals';

type ViewKind = 'dataset' | 'json-tree';

interface ParsedData {
  kind: ViewKind;
  source: string;
  caption: string;
  error?: string;
  frame?: DataFrame;
  tree?: unknown;
  dual?: boolean;
  defaultView?: 'table' | 'tree';
}

function fallbackPoster(block: { poster?: string; caption?: string; name: string }): string {
  if (block.poster) {
    return `<img class="interactive-fallback" src="${escapeHtml(block.poster)}" alt="${escapeHtml(block.caption || block.name)}"/>`;
  }
  return `<p class="interactive-fallback">${escapeHtml(block.caption || 'Interactive figure — see the live page.')}</p>`;
}

function errorHtml(message: string): string {
  return `<p class="data-load-error" role="alert">${escapeHtml(message)}</p>`;
}

function explorerHtml(table: string, tree: string, defaultView: 'table' | 'tree'): string {
  return `<div class="data-explorer" data-default="${defaultView}">
      <div class="data-explorer-switch dataframe-chrome" role="tablist" aria-label="Data view">
        <button type="button" data-view="table" aria-pressed="${defaultView === 'table' ? 'true' : 'false'}">Table</button>
        <button type="button" data-view="tree" aria-pressed="${defaultView === 'tree' ? 'true' : 'false'}">Tree</button>
      </div>
      ${table}
      ${tree}
    </div>`;
}

function langHint(lang: string, specKind: string): 'dataset' | 'csv' | 'json-tree' | 'json' | 'interactive' {
  if (lang === 'dataset' || lang === 'csv' || lang === 'json-tree' || lang === 'json') return lang;
  if (specKind === 'dataset' || specKind === 'csv' || specKind === 'json-tree' || specKind === 'json') {
    return specKind;
  }
  return 'interactive';
}

function parseData(
  input: { lang: string; value: string; attributes: Record<string, string> },
  spec: Record<string, unknown>,
  json: unknown,
): ParsedData {
  const src = asString(spec.src || input.attributes.src);
  const caption = asString(spec.caption || input.attributes.caption);
  const hint = langHint(input.lang, asString(spec.kind));
  const prefersTree = hint === 'json-tree';

  if (src) {
    const loaded = loadDataFile(src);
    if (!loaded.ok) {
      return {
        kind: prefersTree ? 'json-tree' : 'dataset',
        source: src,
        caption: caption || src,
        error: loaded.error,
      };
    }
    if (loaded.format === 'csv') {
      return {
        kind: 'dataset',
        source: src,
        caption: caption || src,
        frame: frameFromCsv(loaded.text),
      };
    }
    const value = loaded.value;
    if (isTabular(value)) {
      return {
        kind: prefersTree ? 'json-tree' : 'dataset',
        source: src,
        caption: caption || src,
        frame: frameFromObjects(value),
        tree: value,
        dual: true,
        defaultView: prefersTree ? 'tree' : 'table',
      };
    }
    const fromSpec = frameFromSpec(asRecord(value));
    if (fromSpec && !prefersTree) {
      return { kind: 'dataset', source: src, caption: caption || src, frame: fromSpec };
    }
    return {
      kind: 'json-tree',
      source: src,
      caption: caption || src,
      tree: value,
      defaultView: 'tree',
    };
  }

  if ((hint === 'csv' || hint === 'interactive') && looksLikeCsv(input.value)) {
    return {
      kind: 'dataset',
      source: 'inline-csv',
      caption: caption || 'csv figure',
      frame: frameFromCsv(input.value),
    };
  }

  const fromSpec = frameFromSpec(spec);
  if (fromSpec && !prefersTree) {
    return {
      kind: 'dataset',
      source: 'dataset',
      caption: caption || 'dataset figure',
      frame: fromSpec,
    };
  }

  const tree = jsonDataOf(spec, json);
  if (isTabular(tree)) {
    return {
      kind: prefersTree ? 'json-tree' : 'dataset',
      source: 'json',
      caption: caption || (prefersTree ? 'json figure' : 'dataset figure'),
      frame: frameFromObjects(tree),
      tree,
      dual: true,
      defaultView: prefersTree ? 'tree' : 'table',
    };
  }

  return {
    kind: 'json-tree',
    source: 'json',
    caption: caption || 'json figure',
    tree,
  };
}

export const interactiveAdapter: BlockAdapter = {
  name: 'interactive',
  category: 4,
  langs: ['interactive', 'dataset', 'json-tree', 'csv', 'json'],
  parse(input) {
    const { props, json } = parseBlockBody(input.value);
    const spec = { ...asRecord(json), ...input.attributes, ...scalarProps(props) };
    const parsed = parseData(input, spec, json);
    const poster = spec.poster ? String(spec.poster) : undefined;
    return {
      props: parsed as unknown as Record<string, unknown>,
      caption: parsed.caption,
      poster,
    };
  },
  html(block) {
    const parsed = block.props as unknown as ParsedData;
    let live = '';
    if (parsed.error) {
      live = errorHtml(parsed.error);
    } else {
      const table = parsed.frame ? dataframeSnapshotHtml(parsed.frame, parsed.source || 'dataset') : undefined;
      const tree = parsed.tree !== undefined ? jsonViewHtml(parsed.tree, parsed.source || 'json') : undefined;
      if (table && tree && parsed.dual) {
        live = explorerHtml(table, tree, parsed.defaultView ?? (parsed.kind === 'json-tree' ? 'tree' : 'table'));
      } else if (parsed.kind === 'dataset' && table) {
        live = table;
      } else if (tree) {
        live = tree;
      } else if (table) {
        live = table;
      } else {
        live = errorHtml('No data to display.');
      }
    }
    return `<div class="interactive-live">${live}</div>${fallbackPoster(block)}`;
  },
  caption(block) {
    return block.caption || `${String(block.props.kind ?? 'interactive')} figure.`;
  },
  visual(block): Visual | null {
    if (block.poster) return { kind: 'image', content: block.poster };
    return cardVisual(interactiveAdapter.caption(block), { kicker: 'interactive' });
  },
  frames: () => null,
  fallback(block) {
    return `${interactiveAdapter.caption(block)} Interactive content is only on the live page.`;
  },
};
