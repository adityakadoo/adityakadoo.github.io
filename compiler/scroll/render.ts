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
 *   @name  <strong>    #name  <u>    \name  the name as mathematics    &name  <code>
 *
 * Spacing is copied from the source, using the whitespace each token recorded in front of
 * itself, so a line reads back exactly as it was written.
 *
 * ## Derivations
 *
 * A term line renders as a block of display maths holding its typing derivation, flush
 * right, and then its reduction to a normal form, flush left. Both are worked out here and
 * neither moves afterwards: in the simply typed calculus every well-typed term reduces to
 * a normal form in finitely many steps, so there is nothing left for the page to do that
 * cannot be done once, at the cost of a few milliseconds a term.
 */
import GithubSlugger from 'github-slugger';
import type { Heading } from '../types';
import type { Block, Document, ListItem } from './ast';
import { check, trace } from './check';
import {
  renderDerived,
  renderHead,
  renderJudgement,
  renderName,
  renderTerm,
} from './tex';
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
    case 'underline':
      return `<u>${escapeHtml(t.value)}</u>`;
    case 'lambda':
      return renderName(t.value);
    // A `&` binds in a type; in prose there is no type around it, so it is the name
    // quoted as a piece of the language rather than set as mathematics.
    case 'all':
      return `<code>${escapeHtml(t.value)}</code>`;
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

  /** One line of a derivation: the term on the left, the reason for it on the right. */
  const line = (term: string, step: string) =>
    `<div class="derivation-line">` +
    `<span class="derivation-term">${term}</span>` +
    `<span class="derivation-reason">${step}</span>` +
    `</div>`;

  /**
   * A term line: the derivation of its type, then the reduction of it to a normal form.
   *
   * Both are worked out here, and they are the same column of lines. Each line is the term
   * on the left and the one thing derived on the right, and the left is what the term
   * became *because of* the right — so reading across says "the term is now this, because
   * that". Settling a binder takes its annotation out of the term; settling a redex reduces
   * it. By the last line the term is in normal form and the right has its type.
   *
   * A term with no type is the end of it — an ill-typed term is not reduced, which is what
   * types are for. It is not a compile error, though: it leaves a perfectly good note, so
   * the reason is written into the block and the page is published.
   */
  function term(b: Extract<Block, { kind: 'term' }>): string {
    const checked = check(b.params, b.term, b.delta, b.expect);
    const body: string[] = [];

    if (checked.deriv) {
      const { lines, cut } = trace(checked.deriv, b.delta);
      for (const l of lines) {
        body.push(
          line(
            l.term ? renderTerm(l.term, l) : '',
            l.step ? renderDerived(l.step, l) : '',
          ),
        );
      }
      // A reduction that ran into a bound has no normal form on the page, so say so rather
      // than letting the last term pass for one.
      if (cut) body.push(`<div class="derivation-elided">\u22ee</div>`);
    } else {
      // Nothing was derived, so there is only the goal that was being attempted.
      body.push(line('', renderJudgement(b.params, b.term)));
    }

    if (!checked.ok) {
      body.push(`<div class="derivation-fault">${escapeHtml(checked.fault.message)}</div>`);
    }

    return `<div class="derivation" role="math" aria-label="A typed term, with the derivation of its type and its reduction">\n${body.join('\n')}\n</div>`;
  }

  function block(b: Block, depth: number): string {
    switch (b.kind) {
      case 'line':
        return `<p>${words(b.words)}</p>`;
      case 'quote':
        return `<blockquote>\n${blocks(b.children, depth)}\n</blockquote>`;
      case 'list':
        return `<ul>\n${b.items.map((it) => item(it, depth)).join('\n')}\n</ul>`;
      case 'term':
        return term(b);
      case 'defn':
        // Head and body are one block, because the body is the definition, not a remark on it.
        return (
          `<div class="definition">\n` +
          `<p class="definition-head">${renderHead(b.name, b.declared)}</p>\n` +
          (b.children.length > 0
            ? `<blockquote class="definition-body">\n${blocks(b.children, depth)}\n</blockquote>\n`
            : '') +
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
