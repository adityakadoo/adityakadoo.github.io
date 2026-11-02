import { knownDiagramTypes, renderDiagram } from '../../diagrams/registry';
import { errorSvg } from '../../diagrams/theme';
import { escapeHtml } from '../html';
import { parseBlockBody, scalarProps } from '../parse-body';
import type { BlockAdapter } from '../types';

function diagramType(lang: string, props: Record<string, string>, attributes: Record<string, string>): string {
  if (lang === 'svg') return 'raw';
  if (lang.startsWith('svg-')) return lang.slice(4);
  return attributes.type || props.type || 'football-field';
}

function wrapRawSvg(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return errorSvg('Empty SVG block.');
  const match = trimmed.match(/<svg\b[^>]*>[\s\S]*<\/svg>/i);
  if (match) {
    let svg = match[0];
    if (!/\sxmlns=/.test(svg)) {
      svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    if (!/\sclass=/.test(svg)) {
      svg = svg.replace(/<svg\b/i, '<svg class="diagram-raw"');
    }
    return svg;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="diagram-raw" viewBox="0 0 400 240" width="400" height="240">${trimmed}</svg>`;
}

function stringProps(props: Record<string, unknown>): Record<string, string> {
  return scalarProps(props);
}

export const diagramAdapter: BlockAdapter = {
  name: 'diagram',
  category: 2,
  langs: ['diagram', 'svg', 'svg-football-field'],
  parse(input) {
    const { props } = parseBlockBody(input.value);
    const merged = { ...scalarProps(props), ...input.attributes };
    const type = diagramType(input.lang, merged, input.attributes);
    const next: Record<string, unknown> = { ...merged, type };
    if (type === 'raw') next.svg = input.value;
    return {
      props: next,
      caption: merged.caption,
    };
  },
  html(block) {
    const type = String(block.props.type ?? 'football-field');
    if (type === 'raw') {
      return `<div class="svg-box" data-diagram="raw">${wrapRawSvg(String(block.props.svg ?? ''))}</div>`;
    }
    const svg = renderDiagram(type, stringProps(block.props));
    return svg
      ? `<div class="svg-box" data-diagram="${escapeHtml(type)}">${svg}</div>`
      : `<div class="svg-box svg-box-error" role="alert">${errorSvg(`Unknown diagram type ${type}. Known types: ${knownDiagramTypes().join(', ')}.`)}</div>`;
  },
  caption(block) {
    if (block.caption) return block.caption;
    const type = String(block.props.type ?? 'diagram').replaceAll('-', ' ');
    const home = block.props.home ? String(block.props.home) : '';
    const away = block.props.away ? String(block.props.away) : '';
    if (home && away) return `A ${type} diagram of ${home} versus ${away}.`;
    return `A ${type} diagram.`;
  },
  visual(block) {
    const type = String(block.props.type ?? 'football-field');
    const svg = type === 'raw' ? wrapRawSvg(String(block.props.svg ?? '')) : renderDiagram(type, stringProps(block.props));
    if (!svg) return null;
    return { kind: 'svg', content: svg, width: 800, height: 520 };
  },
  frames: () => null,
  fallback: (block) => diagramAdapter.caption(block),
};
