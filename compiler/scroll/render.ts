/**
 * HTML backend: tree in, HTML fragment out, as a pure function.
 *
 * Output mirrors what the legacy markdown pipeline produced, so the existing stylesheet
 * applies unchanged: the page title is the `<h1>`, a top-level heading is an `<h2>` wrapped
 * in a `<section>`, and the rest is `<p>`, `<ul>`/`<li>` and `<blockquote>`.
 *
 * Text is always escaped, because no character in a line is markup. Only the five sigils
 * produce anything:
 *
 *   @name  <code>        :name  <em>         #name  <u>
 *   $name  the LaTeX symbol of that name     \name  the name as inline mathematics
 *
 * Spacing is copied from the source, using the whitespace each token recorded in front of
 * itself, so a line reads back exactly as it was written.
 */
import GithubSlugger from 'github-slugger';
import katex from 'katex';
import type { Heading } from '../types';
import type { Block, Document, ListItem } from './ast';
import type { Token } from './tokens';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

export interface Rendered {
  html: string;
  headings: Heading[];
}

const inline = { displayMode: false, output: 'html' as const };

/**
 * `$alpha` is the symbol α, so the name is tried as a command first. A name KaTeX has no
 * command for, such as `$foo`, falls back to being typeset as the bare name rather than
 * reported: a note is written before it is correct, and a stray word is not worth an error.
 */
function symbol(name: string): string {
  try {
    return katex.renderToString(`\\${name}`, { ...inline, throwOnError: true });
  } catch {
    return katex.renderToString(name, { ...inline, throwOnError: false });
  }
}

/** `\n` is the name itself as mathematics: an italic n, the way LaTeX sets a bare letter. */
const variable = (name: string) => katex.renderToString(name, { ...inline, throwOnError: false });

/** One word. Everything that is not a sigil is text, and text is only ever escaped. */
function word(t: Token): string {
  switch (t.kind) {
    case 'code':
      return `<code>${escapeHtml(t.value)}</code>`;
    case 'emph':
      return `<em>${escapeHtml(t.value)}</em>`;
    case 'underline':
      return `<u>${escapeHtml(t.value)}</u>`;
    case 'mathsym':
      return symbol(t.value);
    case 'mathtxt':
      return variable(t.value);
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
