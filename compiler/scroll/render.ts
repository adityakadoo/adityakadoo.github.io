/**
 * HTML backend: tree in, HTML fragment out, as a pure function.
 *
 * Output mirrors what the legacy markdown pipeline produced, so the existing stylesheet
 * applies unchanged: the page title is the `<h1>`, a top-level heading is an `<h2>` wrapped
 * in a `<section>`, and the rest is `<p>`, `<ul>`/`<li>` and `<blockquote>`.
 *
 * Text is always escaped, because no character in a line is markup. Only the four sigils
 * produce anything, and each has a raw / code / maths reading the page's `data-term-view`
 * picks — the same toggle termlines use:
 *
 *   @name  bold (raw keeps the `@`)
 *   #name  underline (raw keeps the `#`)
 *   \name  maths / `<code>` / raw text with the `\`
 *   &name  a translucent red highlight (raw keeps the `&`)
 *
 * Spacing is copied from the source, using the whitespace each token recorded in front of
 * itself, so a line reads back exactly as it was written.
 *
 * ## Termlines
 *
 * A term line is rendered three ways at once — raw, code, and maths — and the page's
 * `data-term-view` chooses which is visible. Raw is a quote holding the input grammar; code
 * is a C++/JS-like reading; maths is the KaTeX derivation. Each line's left is the term
 * before the step on the right, with the active subterm marked.
 */
import GithubSlugger from 'github-slugger';
import type { Heading } from '../types';
import type { Block, Document, ListItem } from './ast';
import { check, trace } from './check';
import {
  htmlCode,
  htmlRaw,
  keywordHtml,
  showCodeDerived,
  showCodeHead,
  showCodeJudgement,
  showRawDerived,
  showRaw,
  showRawHead,
  showRawJudgement,
} from './print';
import {
  renderDerived,
  renderHead,
  renderInductiveHead,
  renderJudgement,
  renderName,
  renderTerm,
  type Display,
} from './tex';
import { piTelescope, type Param, type Type } from './term';
import type { Token } from './tokens';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

export interface Rendered {
  html: string;
  headings: Heading[];
}

/** Three inline readings of one sigil; `data-term-view` shows one. */
const sigilViews = (raw: string, code: string, math: string) =>
  `<span class="prose-sigil">` +
  `<span class="term-view term-view-raw">${raw}</span>` +
  `<span class="term-view term-view-code">${code}</span>` +
  `<span class="term-view term-view-math">${math}</span>` +
  `</span>`;

/** One word. Everything that is not a sigil is text, and text is only ever escaped. */
function word(t: Token): string {
  switch (t.kind) {
    case 'const': {
      const name = escapeHtml(t.value);
      return sigilViews(`<strong>@${name}</strong>`, `<strong>${name}</strong>`, `<strong>${name}</strong>`);
    }
    case 'ind': {
      const name = escapeHtml(t.value);
      return sigilViews(`<em>$${name}</em>`, `<em>${name}</em>`, `<em>${name}</em>`);
    }
    case 'underline': {
      const name = escapeHtml(t.value);
      return sigilViews(`<u>#${name}</u>`, `<u>${name}</u>`, `<u>${name}</u>`);
    }
    case 'lambda': {
      const name = escapeHtml(t.value);
      // Maths: KaTeX (and a command look-up). Code: inline code. Raw: the sigil kept.
      return sigilViews(escapeHtml(`\\${t.value}`), `<code>${name}</code>`, renderName(t.value));
    }
    case 'all': {
      const name = escapeHtml(t.value);
      // A `&` in prose marks a phrase; raw keeps the sigil so the source is recoverable.
      const mark = (s: string) => `<span class="prose-focus">${s}</span>`;
      return sigilViews(mark(`&amp;${name}`), mark(name), mark(name));
    }
    default:
      return escapeHtml(t.value);
  }
}

/** A line of words, with the spacing it was written with. */
const words = (ws: Token[]) => ws.map((t, i) => (i === 0 ? '' : t.pre) + word(t)).join('');

/** The same line as plain text, for a table of contents entry and for its slug. */
const plain = (ws: Token[]) => ws.map((t, i) => (i === 0 ? '' : t.pre) + t.value).join('');

/** One derivation line: term on the left, reason on the right. */
const line = (term: string, step: string) =>
  `<div class="derivation-line">` +
  `<span class="derivation-term">${term}</span>` +
  `<span class="derivation-reason">${step}</span>` +
  `</div>`;

/** A code-view line: muted body, focus in red, reason as a trailing comment. */
const codeLine = (term: string, step: string) => {
  if (!term && !step) return '';
  if (!term) return `<div class="derivation-line"><span class="derivation-reason">${keywordHtml(escapeHtml(step))}</span></div>`;
  if (!step) {
    return `<div class="derivation-line"><span class="derivation-term">${term}</span></div>`;
  }
  return (
    `<div class="derivation-line">` +
    `<span class="derivation-term">${term}</span>` +
    `<span class="derivation-reason">${keywordHtml(escapeHtml(step))}</span>` +
    `</div>`
  );
};

export function renderHtml(doc: Document): Rendered {
  const slugger = new GithubSlugger();
  const headings: Heading[] = [];

  /** @param depth how many headings enclose this one; 0 is top level and renders as `h2`. */
  function blocks(list: Block[], depth: number): string {
    return list.map((b) => block(b, depth)).filter(Boolean).join('\n');
  }

  function item(it: ListItem, depth: number): string {
    const body = blocks(it.children, depth);
    return `<li>${words(it.words)}${body ? `\n${body}\n` : ''}</li>`;
  }

  /**
   * Build the three readings of one derivation from the same lines.
   *
   * Math keeps KaTeX; raw writes the input grammar into a quote; code writes the C++/JS
   * reading in the same two columns. The fault, if any, is shared and always visible.
   */
  function views(opts: {
    math: string[];
    raw: string[];
    code: string[];
    fault?: string;
    label: string;
  }): string {
    const fault = opts.fault
      ? `<div class="derivation-fault">${escapeHtml(opts.fault)}</div>`
      : '';
    return (
      `<div class="term-views" data-label="${escapeHtml(opts.label)}">\n` +
      `<blockquote class="term-view term-view-raw derivation derivation-plain" aria-label="${escapeHtml(opts.label)} (raw)">\n` +
      opts.raw.join('\n') +
      (fault ? `\n${fault}` : '') +
      `\n</blockquote>\n` +
      `<div class="term-view term-view-code derivation derivation-code" aria-label="${escapeHtml(opts.label)} (code)">\n` +
      opts.code.filter(Boolean).join('\n') +
      (opts.fault ? `\n<div class="derivation-fault">${escapeHtml(opts.fault)}</div>` : '') +
      `\n</div>\n` +
      `<div class="term-view term-view-math derivation" role="math" aria-label="${escapeHtml(opts.label)}">\n` +
      opts.math.join('\n') +
      (fault ? `\n${fault}` : '') +
      `\n</div>\n` +
      `</div>`
    );
  }

  /**
   * A term line: the derivation of its type, then the reduction of it to a normal form,
   * once for each view.
   */
  function term(b: Extract<Block, { kind: 'term' }>): string {
    const checked = check(b.params, b.term, b.delta, b.expect);
    const math: string[] = [];
    const raw: string[] = [];
    const code: string[] = [];

    if (checked.deriv) {
      const { lines, cut } = trace(checked.deriv, b.delta);
      for (const l of lines) {
        // Focus marks the LHS subterm the RHS rule is about; reasons themselves stay plain.
        const d: Display = {
          bare: l.bare,
          known: l.known,
          types: l.types,
          focus: l.focus,
          focusAnn: l.focusAnn,
        };
        const plain: Display = { bare: l.bare, known: l.known, types: l.types };
        math.push(
          line(l.term ? renderTerm(l.term, d) : '', l.step ? renderDerived(l.step, plain) : ''),
        );
        raw.push(
          line(
            l.term ? keywordHtml(htmlRaw(l.term, 0, d)) : '',
            l.step ? keywordHtml(escapeHtml(showRawDerived(l.step, plain))) : '',
          ),
        );
        code.push(
          codeLine(
            l.term ? keywordHtml(htmlCode(l.term, 0, d)) : '',
            l.step ? showCodeDerived(l.step, plain) : '',
          ),
        );
      }
      if (cut) {
        math.push(`<div class="derivation-elided">\u22ee</div>`);
        raw.push(`<div class="derivation-elided">\u22ee</div>`);
        code.push(`<div class="derivation-elided">...</div>`);
      }
    } else {
      math.push(line('', renderJudgement(b.params, b.term)));
      raw.push(line('', keywordHtml(escapeHtml(showRawJudgement(b.params, b.term)))));
      code.push(codeLine('', `// ${showCodeJudgement(b.params, b.term)}`));
    }

    return views({
      math,
      raw,
      code,
      fault: checked.ok ? undefined : checked.fault.message,
      label: 'A typed term, with the derivation of its type and its reduction',
    });
  }

  function headViews(name: string, declared?: Type, levels: string[] = [], params: Param[] = []): string {
    return (
      `<div class="term-views definition-heads">\n` +
      `<p class="term-view term-view-raw definition-head definition-head-plain"><code>${keywordHtml(escapeHtml(showRawHead(name, declared, levels, params)))}</code></p>\n` +
      `<p class="term-view term-view-code definition-head definition-head-plain"><code>${keywordHtml(escapeHtml(showCodeHead(name, declared, levels, params)))}</code></p>\n` +
      `<p class="term-view term-view-math definition-head">${renderHead(name, declared, levels, params)}</p>\n` +
      `</div>`
    );
  }

  /** What the compiler found in an inductive, so a reader can see that it was accepted. */
  function inductiveStatus(b: Extract<Block, { kind: 'inductive' }>): string {
    const n = b.ctors.length;
    const rec = b.recursor;
    const into = rec.levels.length > b.levels.length ? 'any Sort_v' : 'Prop only';
    const ctors = n === 0 ? 'no constructors, so it is empty' : `${n} constructor${n === 1 ? '' : 's'}: ${b.ctors.map((c) => `<code>${escapeHtml(c.name)}</code>`).join(', ')}`;
    const members = b.children.filter((c) => c.kind === 'defn' && c.children.some((t) => t.kind === 'term' && !t.blank));
    return (
      `<p class="definition-status definition-status-ok" role="status">` +
      `<strong>✓ inductive</strong> — ${ctors}; eliminates into ${into}` +
      (members.length > 0 ? `; ${members.length} member${members.length === 1 ? '' : 's'}` : '') +
      `<br><span class="definition-status-rec">recursor <code>${keywordHtml(`${escapeHtml(b.name)}.rec`)}</code>: <code>${keywordHtml(escapeHtml(showRaw(piTelescope(rec.params, rec.type))))}</code></span>` +
      `</p>\n`
    );
  }

  /** A body under a head ending in a sort that held no constructor: a constant, not an inductive. */
  function notInductive(b: Extract<Block, { kind: 'defn' }>): string {
    let t: Type = b.declared;
    while (t.t === 'pi') t = t.to;
    if (t.t !== 'sort' || b.body || b.children.length === 0) return '';
    return (
      `<p class="definition-status definition-status-warn" role="status">` +
      `<strong>⚠ not an inductive</strong> — its body has no constructor (a line "name: type = _" or "name = _") ` +
      `and no term line, so it is a plain constant with no recursor</p>\n`
    );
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
        // `= _` says nothing a reader could check, so it is left to the definition's head.
        return b.blank ? '' : term(b);
      case 'defn':
        // Head and body are one block, because the body is the definition, not a remark on it.
        return (
          `<div class="definition">\n` +
          `${headViews(b.owner ? b.name.slice(b.owner.length + 1) : b.name, b.declared, b.levels, b.params)}\n` +
          notInductive(b) +
          (b.children.length > 0
            ? `<blockquote class="definition-body">\n${blocks(b.children, depth)}\n</blockquote>\n`
            : '') +
          `</div>`
        );
      case 'inductive': {
        // Raw writes the head as it was typed, `Name_u<A: T>: typing`, and code puts the type
        // in front, `typing Name_u<T A>`.
        const raw = showRawHead(b.name, b.typing, b.levels, b.params);
        const code = showCodeHead(b.name, b.typing, b.levels, b.params);
        return (
          `<div class="definition inductive">\n` +
          `<div class="term-views definition-heads">\n` +
          `<p class="term-view term-view-raw definition-head definition-head-plain"><code>${keywordHtml(escapeHtml(raw))}</code></p>\n` +
          `<p class="term-view term-view-code definition-head definition-head-plain"><code>${keywordHtml(escapeHtml(code))}</code></p>\n` +
          `<p class="term-view term-view-math definition-head">${renderInductiveHead(b.name, b.typing, b.levels, b.params)}</p>\n` +
          `</div>\n` +
          inductiveStatus(b) +
          (b.children.length > 0
            ? `<blockquote class="definition-body">\n${blocks(b.children, depth)}\n</blockquote>\n`
            : '') +
          `</div>`
        );
      }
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
