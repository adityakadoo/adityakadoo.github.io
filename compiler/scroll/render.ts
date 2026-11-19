/**
 * HTML backend: tree in, HTML fragment out, as a pure function.
 *
 * Output mirrors what the legacy markdown pipeline produced, so the existing stylesheet
 * applies unchanged: the page title is the `<h1>`, a top-level heading is an `<h2>` wrapped
 * in a `<section>`, and the rest is `<p>`, `<ul>`/`<li>` and `<blockquote>`.
 *
 * Text is always escaped, because no character in a line is markup. Only the four sigils
 * produce anything:
 *
 *   @name  <strong>    :name  <em>    #name  <u>    \name  the name as mathematics
 *
 * Spacing is copied from the source, using the whitespace each token recorded in front of
 * itself, so a line reads back exactly as it was written.
 *
 * ## Derivations
 *
 * A term line renders as a block of display maths holding the term, and the reduction that
 * follows runs in the browser rather than here. So the block carries its term as JSON and
 * the page reduces it a step at a time; what is rendered here is the first line, which is
 * what a reader without JavaScript sees and keeps.
 */
import GithubSlugger from 'github-slugger';
import type { Heading } from '../types';
import type { Block, Document, ListItem } from './ast';
import { renderHead, renderName, renderStep } from './tex';
import type { Token } from './tokens';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

export interface Rendered {
  html: string;
  headings: Heading[];
}

/** One word. Everything that is not a sigil is text, and text is only ever escaped. */
function word(t: Token): string {
  switch (t.kind) {
    case 'const':
      return `<strong>${escapeHtml(t.value)}</strong>`;
    case 'emph':
      return `<em>${escapeHtml(t.value)}</em>`;
    case 'underline':
      return `<u>${escapeHtml(t.value)}</u>`;
    case 'lambda':
      return renderName(t.value);
    default:
      return escapeHtml(t.value);
  }
}

/** A line of words, with the spacing it was written with. */
const words = (ws: Token[]) => ws.map((t, i) => (i === 0 ? '' : t.pre) + word(t)).join('');

/** The same line as plain text, for a table of contents entry and for its slug. */
const plain = (ws: Token[]) => ws.map((t, i) => (i === 0 ? '' : t.pre) + t.value).join('');

export function renderHtml(doc: Document): Rendered {
  const slugger = new GithubSlugger();
  const headings: Heading[] = [];

  /** @param depth how many headings enclose this one; 0 is top level and renders as `h2`. */
  function blocks(list: Block[], depth: number): string {
    return list.map((b) => block(b, depth)).join('\n');
  }

  function item(it: ListItem, depth: number): string {
    const body = blocks(it.children, depth);
    return `<li>${words(it.words)}${body ? `\n${body}\n` : ''}</li>`;
  }

  function block(b: Block, depth: number): string {
    switch (b.kind) {
      case 'line':
        return `<p>${words(b.words)}</p>`;
      case 'quote':
        return `<blockquote>\n${blocks(b.children, depth)}\n</blockquote>`;
      case 'list':
        return `<ul>\n${b.items.map((it) => item(it, depth)).join('\n')}\n</ul>`;
      case 'term': {
        // `data-term` and `data-delta` are the whole input the browser needs: term, and the
        // constants that term can reach. It reduces from here on.
        const term = escapeHtml(JSON.stringify(b.term));
        const delta = escapeHtml(JSON.stringify(b.delta));
        return (
          `<div class="derivation" data-term="${term}" data-delta="${delta}" tabindex="0" role="math"` +
          ` aria-label="Lambda term; scroll over it, or press the down arrow, to reduce it">\n` +
          `<div class="derivation-step">${renderStep(b.term, true)}</div>\n` +
          `</div>`
        );
      }
      case 'defn':
        // Head and body are one block, because the body is the definition, not a remark on it.
        return (
          `<div class="definition">\n` +
          `<p class="definition-head">${renderHead(b.name, b.params)}</p>\n` +
          `<blockquote class="definition-body">\n${blocks(b.children, depth)}\n</blockquote>\n` +
          `</div>`
        );
      case 'heading': {
        const text = plain(b.words);
        const slug = slugger.slug(text);
        // The page title is the h1, so the outermost heading here is an h2. Past h6 the tag
        // clamps and `aria-level` keeps the real depth for a screen reader.
        const level = depth + 2;
        const tag = Math.min(level, 6);
        const aria = level > 6 ? ` role="heading" aria-level="${level}"` : '';
        const label = words(b.words);
        headings.push({ depth: level, text, slug, html: label });
        const head = `<h${tag} id="${slug}"${aria}>${label}</h${tag}>`;
        const body = blocks(b.children, depth + 1);
        const inner = body ? `${head}\n${body}` : head;
        return depth === 0 ? `<section>${inner}\n</section>` : inner;
      }
    }
  }

  return { html: blocks(doc.blocks, 0), headings };
}
