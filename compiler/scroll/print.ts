/**
 * Plain-text printers for a term: the input grammar, and a C++/JS-like reading.
 *
 * The maths printer lives in `tex.ts`. These two are what the raw and code views of a
 * termline put in a quote or a code block, so a reader can switch without the page being
 * rebuilt. Both respect a `Display`, the same way the maths one does: a settled binder
 * drops its annotation, and a settled nullary constant drops its brackets.
 */
import type { Derived } from './check';
import {
  DEAD,
  callOf,
  isArrow,
  showLevel,
  showSort,
  showTerm,
  sugarOf,
  type Level,
  type Param,
  type Path,
  type Term,
  type Type,
} from './term';
import type { Display } from './tex';

const NONE: ReadonlySet<string> = new Set();
const bareless = (d?: Display): Display | undefined =>
  d && { ...d, bare: NONE, focus: undefined, focusAnn: undefined };

const RULE: Record<string, string> = {
  sort: 'sort',
  var: 'var',
  appl: 'appl',
  abst: 'abst',
  form: 'form',
  const: 'const',
  conv: 'conv',
  cumul: 'cumul',
};

const ruleOf = (rule: string) => `(${RULE[rule] ?? rule})`;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

const atFocus = (path: Path, d?: Display) =>
  !!d?.focus && d.focus.join('.') === path.join('.');

/** Wrap the focused subterm when the printer is building HTML for a derivation line. */
const markHtml = (s: string, path: Path, d?: Display): string =>
  atFocus(path, d) && !d?.focusAnn ? `<span class="term-focus">${s}</span>` : s;

const markAnnHtml = (s: string, path: Path, d?: Display): string =>
  atFocus(path, d) && d?.focusAnn ? `<span class="term-focus">${s}</span>` : s;

// -- keywords ----------------------------------------------------------------------------

/**
 * A level as it is printed, escaped for HTML, down to `depth` nested `max` / `imax`: what can
 * follow an underscore, so what a keyword in a level position can be told apart from.
 */
const levelPattern = (depth: number): string => {
  const atom = '(?:\\d+|[A-Za-z][A-Za-z0-9]*)';
  let level = `${atom}(?:\\+\\d+)*`;
  for (let i = 0; i < depth; i++) {
    level = `(?:(?:i?max)&lt;${level},${level}&gt;|${atom})(?:\\+\\d+)*`;
  }
  return level;
};
const LEVEL_LIST = new RegExp(`_${levelPattern(4)}(?:,${levelPattern(4)})*`, 'g');
const LEVEL_OP = /(?<![A-Za-z0-9])(?:i?max)(?=&lt;)/g;
/** The sorts and the built-in inductives, wherever one stands as a name; and `rec` after a dot. */
const KEYWORD = /(?<![A-Za-z0-9_.])(?:Prop|Type|Sort|Unit|Void|Prod|Sum|Sigma|True|False)(?![A-Za-z0-9])|(?<=\.)rec(?![A-Za-z0-9])/g;

const keyword = (word: string) => `<span class="kw">${word}</span>`;

/**
 * Wrap each keyword in printed, escaped term text in a `.kw` span, so it can be set in a face of
 * its own: `Prop`, `Type`, `Sort`, `Unit`, `Void`, `Prod`, the `rec` of `x.rec`, and the `max` and
 * `imax` of a level. Only the printers' own output goes through here, where a word is a
 * keyword by where it stands: `max` is one inside a level list, never as a name.
 */
export function keywordHtml(html: string): string {
  return html
    .split(/(<[^>]*>)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(LEVEL_LIST, (run) => run.replace(LEVEL_OP, keyword))
            .replace(KEYWORD, keyword),
    )
    .join('');
}

// -- one printer, two readings ------------------------------------------------------------

/**
 * A term, printed in one of two readings and as plain text or as HTML.
 *
 *   raw   the input grammar, so that what is shown can be typed back:
 *           `(x: Nat) => f x`    `(n: Nat) -> Vec_0<Nat, n>`    `Nat -> Nat`    `succ zero`
 *   code  a C++/JS-like reading: an application is written `f(x)`, a binder is in brackets
 *           with its type in front of its name and its body in braces, so a nest of binders
 *           reads as a nest of scopes:
 *           `(Nat x) => { f(x) }`    `(Nat n) -> { Vec_0<Nat, n> }`    `succ(zero)`
 *
 * Both take a `Display` the way the maths printer does: a settled binder drops its
 * annotation and keeps its name. What is called has its levels after an underscore and its
 * arguments in angle brackets, `name_levels<args>`, in both readings.
 *
 * The one rule about brackets is that a binder or an arrow reaches as far right as it can,
 * so it is bracketed wherever something follows it: as the type of a binder, as the left of
 * an arrow, or as what is applied. `prec` says which of those the term stands in, as it does
 * for `showTerm`: 0 admits anything, 1 and 2 keep a binder or an arrow out, and 3 keeps an
 * application out too, which is what an argument is.
 */
type Style = 'raw' | 'code';

function print(style: Style, html: boolean, t: Term, prec: number, d: Display | undefined, path: Path): string {
  const text = html ? esc : (s: string) => s;
  const ARROW = html ? '-&gt;' : '->';
  const FAT = html ? '=&gt;' : '=>';
  const down = (i: number) => [...path, i];
  const sub = (u: Term, p: number, at: Path, dd = d) => print(style, html, u, p, dd, at);
  const wrap = (s: string, at: number) => (prec >= at ? `(${s})` : s);
  const mark = (s: string, at: Path) => (html ? markHtml(s, at, d) : s);
  const markAnn = (s: string, at: Path) => (html ? markAnnHtml(s, at, d) : s);
  const LT = html ? '&lt;' : '<';
  const GT = html ? '&gt;' : '>';
  const under = (levels: Level[]) => (levels.length === 0 ? '' : `_${levels.map((l) => text(showLevel(l))).join(',')}`);
  let out: string;
  switch (t.t) {
    case 'sort':
      out = text(showSort(t.level));
      break;
    case 'var':
      out = text(t.name);
      break;
    case 'const':
    case 'app': {
      const c = callOf(t, path, true);
      const sugar = c && sugarOf(c);
      if (sugar) {
        switch (sugar.k) {
          case 'prod':
            out = wrap(`${sub(sugar.a.term, 2.5, sugar.a.path)}*${sub(sugar.b.term, 2, sugar.b.path)}`, 2.5);
            break;
          case 'sum':
            out = wrap(`${sub(sugar.a.term, 2.25, sugar.a.path)}+${sub(sugar.b.term, 2, sugar.b.path)}`, 2.25);
            break;
          case 'sigma':
            out = wrap(`(${sugar.name}: ${sub(sugar.from.term, 0, sugar.from.path)})*${sub(sugar.to.term, 2, sugar.to.path)}`, 2.5);
            break;
          case 'dpair':
            out = `(${sugar.name}: ${sub(sugar.from.term, 0, sugar.from.path)}, ${sub(sugar.second.term, 0, sugar.second.path)})`;
            break;
          case 'tuple':
            out = `(${sugar.parts.map((i) => sub(i.term, 0, i.path)).join(', ')})`;
            break;
          case 'unit':
            out = sugar.level ? `()_${text(showLevel(sugar.level))}` : '()';
            break;
        }
        break;
      }
      if (c) {
        const items = c.union.map((i) => sub(i.term, 0, i.path)).join(', ');
        const head = `${text(c.name)}${under(c.levels)}${c.union.length === 0 ? '' : `${LT}${items}${GT}`}`;
        const body = c.recv ? `${sub(c.recv.term, 3, c.recv.path)}.${head}` : head;
        if (c.rest.length === 0) {
          out = body;
        } else if (style === 'raw') {
          out = wrap(`${body} ${c.rest.map((r) => sub(r.term, 3, r.path)).join(' ')}`, 3);
        } else {
          out = `${body}(${c.rest.map((r) => sub(r.term, 0, r.path)).join(', ')})`;
        }
        break;
      }
      const f = t as Extract<Term, { t: 'app' }>;
      out =
        style === 'raw'
          ? wrap(`${sub(f.fn, 2, down(0))} ${sub(f.arg, 3, down(1))}`, 3)
          : `${sub(f.fn, 2, down(0))}(${sub(f.arg, 0, down(1))})`;
      break;
    }
    case 'lam': {
      const bare = d?.bare.has(path.join('.'));
      const name = text(t.param);
      if (t.param === DEAD) {
        const ann = sub(t.type, 2, [], bareless(d));
        const body = sub(t.body, 0, down(0));
        out = wrap(style === 'raw' ? `${markAnn(ann, path)} ${FAT} ${body}` : `${markAnn(ann, path)} ${FAT} { ${body} }`, 1);
      } else {
        const ann = bare ? '' : sub(t.type, 0, [], bareless(d));
        const body = sub(t.body, 0, down(0));
        if (style === 'raw') {
          const head = markAnn(bare ? `(${name})` : `(${name}: ${ann})`, path);
          out = wrap(`${head} ${FAT} ${body}`, 1);
        } else {
          const head = markAnn(bare ? `(${name})` : `(${ann} ${name})`, path);
          out = wrap(`${head} ${FAT} { ${body} }`, 1);
        }
      }
      break;
    }
    case 'pi': {
      if (isArrow(t)) {
        out = wrap(`${sub(t.from, 2, down(0))} ${ARROW} ${sub(t.to, 0, down(1))}`, 1);
      } else if (style === 'raw') {
        const head = markAnn(`(${text(t.param)}: ${sub(t.from, 0, down(0))})`, path);
        out = wrap(`${head} ${ARROW} ${sub(t.to, 0, down(1))}`, 1);
      } else {
        const head = markAnn(`(${sub(t.from, 0, down(0))} ${text(t.param)})`, path);
        out = wrap(`${head} ${ARROW} { ${sub(t.to, 0, down(1))} }`, 1);
      }
      break;
    }
  }
  return mark(out, path);
}

// -- raw: the input grammar --------------------------------------------------------------

/**
 * A term as the author would write it.
 *
 * The same reading `showTerm` uses for error messages, with the derivation's display applied
 * so a settled binder looks the way it does in the maths column.
 */
export const showRaw = (t: Term, prec = 0, d?: Display, path: Path = []): string =>
  print('raw', false, t, prec, d, path);

/**
 * Raw term as HTML: text escaped, focused subterm wrapped in `.term-focus`.
 *
 * Used by the raw derivation column; plain `showRaw` stays for tests and error strings.
 */
export const htmlRaw = (t: Term, prec = 0, d?: Display, path: Path = []): string =>
  print('raw', true, t, prec, d, path);

const showRawParam = (p: Param, d?: Display) => `${p.name}: ${showRaw(p.type, 0, bareless(d))}`;

export function showRawDerived(step: Derived, d: Display): string {
  switch (step.k) {
    case 'ctx':
      return `${ruleOf('var')} ${step.ctx.map((p) => showRawParam(p, d)).join(', ')}`;
    case 'bind':
      return `${ruleOf('var')} ${showRawParam(step.param, d)}`;
    case 'typed':
      // The left marks the term; the reason only needs the type. (var) keeps `x : σ` above.
      return `${ruleOf(step.rule)} ${showRaw(step.type, 0, bareless(d))}`;
    case 'done':
      return showRaw(step.type, 0, bareless(d));
  }
}

export function showRawJudgement(ctx: Param[], term: Term, type?: Type): string {
  const gamma = ctx.length ? `${ctx.map(showRawParam).join(', ')} ⊢ ` : '';
  return `${gamma}${showRaw(term)}${type ? ` : ${showRaw(type)}` : ''}`;
}

/** `name_levels<x: T>: declared`, which is the head as it was written. */
export function showRawHead(name: string, declared?: Type, levels: string[] = [], params: Param[] = []): string {
  const lv = levels.length === 0 ? '' : `_${levels.join(',')}`;
  const ps = params.length === 0 ? '' : `<${params.map((p) => showRawParam(p)).join(', ')}>`;
  return `${name}${lv}${ps}${declared ? `: ${showRaw(declared)}` : ''}`;
}

/** The source form of a term line: `=`, then the term. */
export function showRawLine(term: Term): string {
  return `= ${showRaw(term)}`;
}

// Re-export the plain printer under the name the raw view reaches for when nothing is settled.
export { showTerm as showRawPlain };

// -- code: a C++/JS-like reading ---------------------------------------------------------

/**
 * A term as a small functional language in C++/JS clothing.
 *
 *   `Nat x => f(x)`   →  `(Nat x) => { f(x) }`
 *   `Nat x -> B`      →  `(Nat x) -> { B }`       when the binder is live
 *   `A -> B`          →  `A -> B`                 when it is dead
 *   `Type_0`          →  `Type_0`
 *
 * Braces wrap a binder's body so a nest of them still reads as a nest of scopes. A settled
 * binder drops the annotation and keeps the name.
 */
export const showCode = (t: Term, prec = 0, d?: Display, path: Path = []): string =>
  print('code', false, t, prec, d, path);

/**
 * Code reading as HTML: text escaped, focused subterm wrapped in `.term-focus`.
 *
 * The code view paints non-focus text muted and the focus red, so a box is unnecessary.
 */
export const htmlCode = (t: Term, prec = 0, d?: Display, path: Path = []): string =>
  print('code', true, t, prec, d, path);

const showCodeParam = (p: Param, d?: Display) => `${showCode(p.type, 0, bareless(d))} ${p.name}`;

export function showCodeDerived(step: Derived, d: Display): string {
  switch (step.k) {
    case 'ctx':
      return `// ${ruleOf('var')} ${step.ctx.map((p) => showCodeParam(p, d)).join(', ')}`;
    case 'bind':
      return `// ${ruleOf('var')} ${showCodeParam(step.param, d)}`;
    case 'typed':
      return `// ${ruleOf(step.rule)} ${showCode(step.type, 0, bareless(d))}`;
    case 'done':
      return `// ${showCode(step.type, 0, bareless(d))}`;
  }
}

export function showCodeJudgement(ctx: Param[], term: Term, type?: Type): string {
  const gamma = ctx.length ? `${ctx.map(showCodeParam).join(', ')} |- ` : '';
  return `${gamma}${showCode(term)}${type ? `: ${showCode(type)}` : ''}`;
}

/** `declared name_levels<T x>`: the head as a declaration, with its type in front. */
export function showCodeHead(name: string, declared?: Type, levels: string[] = [], params: Param[] = []): string {
  const lv = levels.length === 0 ? '' : `_${levels.join(',')}`;
  const ps = params.length === 0 ? '' : `<${params.map((p) => showCodeParam(p)).join(', ')}>`;
  const head = `${name}${lv}${ps}`;
  return declared ? `${showCode(declared)} ${head}` : head;
}

/** A term line as code: the term. */
export function showCodeLine(term: Term): string {
  return showCode(term);
}
