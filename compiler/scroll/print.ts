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
  formerSpine,
  isArrow,
  isFormer,
  showFormer,
  showLevels,
  showSort,
  showTerm,
  spineArgPath,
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

// -- raw: the input grammar --------------------------------------------------------------

/**
 * A term as the author would write it.
 *
 * The same reading `showTerm` uses for error messages, with the derivation's display applied
 * so a settled binder and a settled constant look the way they do in the maths column.
 */
export function showRaw(t: Term, prec = 0, d?: Display, path: Path = []): string {
  const down = (i: number) => [...path, i];
  const wrap = (s: string, at: number) => (prec > at ? `(${s})` : s);
  switch (t.t) {
    case 'sort':
      return showSort(t.level);
    case 'var':
      return t.name;
    case 'const': {
      if (isFormer(t.name)) return showFormer(t);
      if (t.args.length === 0 && t.levels.length === 0 && d?.known.has(t.name)) return t.name;
      return `@${t.name}${showLevels(t.levels)}(${t.args.map((a, i) => showRaw(a, 0, d, down(i))).join(', ')})`;
    }
    case 'app': {
      const spine = formerSpine(t);
      const arity = spine ? d?.arities?.get(spine.head.name) : undefined;
      if (spine && (arity === undefined || spine.args.length === arity)) {
        const n = spine.args.length;
        return `${showFormer(spine.head)}(${spine.args.map((a, k) => showRaw(a, 0, d, spineArgPath(path, k, n))).join(', ')})`;
      }
      return wrap(`${showRaw(t.fn, 2, d, down(0))} ${showRaw(t.arg, 3, d, down(1))}`, 2);
    }
    case 'lam': {
      const ann = d?.bare.has(path.join('.')) ? '' : ` : ${showRaw(t.type, 1, bareless(d))}`;
      return wrap(`\\${t.param}${ann} ${showRaw(t.body, 0, d, down(0))}`, 0);
    }
    case 'pi': {
      if (isArrow(t)) {
        return wrap(`${showRaw(t.from, 2, d, down(0))} -> ${showRaw(t.to, 1, d, down(1))}`, 1);
      }
      const ann = ` : ${showRaw(t.from, 1, d, down(0))}`;
      return wrap(`&${t.param}${ann} ${showRaw(t.to, 0, d, down(1))}`, 0);
    }
  }
}

/**
 * Raw term as HTML: text escaped, focused subterm wrapped in `.term-focus`.
 *
 * Used by the raw derivation column; plain `showRaw` stays for tests and error strings.
 */
export function htmlRaw(t: Term, prec = 0, d?: Display, path: Path = []): string {
  const down = (i: number) => [...path, i];
  const wrap = (s: string, at: number) => (prec > at ? `(${s})` : s);
  let out: string;
  switch (t.t) {
    case 'sort':
      out = esc(showSort(t.level));
      break;
    case 'var':
      out = esc(t.name);
      break;
    case 'const': {
      if (isFormer(t.name)) {
        out = esc(showFormer(t));
        break;
      }
      if (t.args.length === 0 && t.levels.length === 0 && d?.known.has(t.name)) {
        out = esc(t.name);
        break;
      }
      out = `@${esc(t.name)}${esc(showLevels(t.levels))}(${t.args.map((a, i) => htmlRaw(a, 0, d, down(i))).join(', ')})`;
      break;
    }
    case 'app': {
      const spine = formerSpine(t);
      const arity = spine ? d?.arities?.get(spine.head.name) : undefined;
      if (spine && (arity === undefined || spine.args.length === arity)) {
        const n = spine.args.length;
        out = `${esc(showFormer(spine.head))}(${spine.args.map((a, k) => htmlRaw(a, 0, d, spineArgPath(path, k, n))).join(', ')})`;
        break;
      }
      out = wrap(`${htmlRaw(t.fn, 2, d, down(0))} ${htmlRaw(t.arg, 3, d, down(1))}`, 2);
      break;
    }
    case 'lam': {
      const ann = d?.bare.has(path.join('.')) ? '' : ` : ${htmlRaw(t.type, 1, bareless(d))}`;
      const head = markAnnHtml(`${esc(t.param)}${ann}`, path, d);
      out = wrap(`\\${head} ${htmlRaw(t.body, 0, d, down(0))}`, 0);
      break;
    }
    case 'pi': {
      if (isArrow(t)) {
        out = wrap(`${htmlRaw(t.from, 2, d, down(0))} -&gt; ${htmlRaw(t.to, 1, d, down(1))}`, 1);
      } else {
        const ann = ` : ${htmlRaw(t.from, 1, d, down(0))}`;
        const head = markAnnHtml(`${esc(t.param)}${ann}`, path, d);
        out = wrap(`&amp;${head} ${htmlRaw(t.to, 0, d, down(1))}`, 0);
      }
      break;
    }
  }
  return markHtml(out, path, d);
}

const showRawParam = (p: Param, d?: Display) => `${p.name} : ${showRaw(p.type, 0, bareless(d))}`;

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

export function showRawHead(name: string, declared?: Type, levels: string[] = []): string {
  const lv = levels.length === 0 ? '' : `<${levels.join(', ')}>`;
  return `@${name}${lv}${declared ? ` : ${showRaw(declared)}` : ''}`;
}

/** The source form of a term line: params, then `=`, then the term. */
export function showRawLine(params: Param[], term: Term): string {
  const head = params.length ? `${params.map(showRawParam).join(', ')} = ` : '= ';
  return head + showRaw(term);
}

// Re-export the plain printer under the name the raw view reaches for when nothing is settled.
export { showTerm as showRawPlain };

// -- code: a C++/JS-like reading ---------------------------------------------------------

/**
 * A term as a small functional language in C++/JS clothing.
 *
 *   `\x : A f x`     →  `(A x) => { f(x) }`
 *   `&x : A B`       →  `(A x) -> { B }`          when the binder is live
 *   `A -> B`         →  `A -> B`                  when it is dead
 *   `f x y`          →  `f(x)(y)`
 *   `@zero()`        →  `zero()`
 *   `Type<0>`        →  `Type<0>`
 *
 * Braces wrap a binder's body so a nest of them still reads as a nest of scopes. A settled
 * binder drops the annotation and keeps the name; a settled nullary constant drops `()`.
 */
export function showCode(t: Term, prec = 0, d?: Display, path: Path = []): string {
  const down = (i: number) => [...path, i];
  const wrap = (s: string, at: number) => (prec > at ? `(${s})` : s);
  switch (t.t) {
    case 'sort':
      return showSort(t.level);
    case 'var':
      return t.name;
    case 'const': {
      // The code reading drops sigils, a former's `$` with the rest: `Vec<u>`, `Nat`.
      if (isFormer(t.name)) return `${t.name.slice(1)}${showLevels(t.levels)}`;
      if (t.args.length === 0 && t.levels.length === 0 && d?.known.has(t.name)) return t.name;
      return `${t.name}${showLevels(t.levels)}(${t.args.map((a, i) => showCode(a, 0, d, down(i))).join(', ')})`;
    }
    case 'app': {
      const spine = formerSpine(t);
      const arity = spine ? d?.arities?.get(spine.head.name) : undefined;
      if (spine && (arity === undefined || spine.args.length === arity)) {
        const n = spine.args.length;
        const head = `${spine.head.name.slice(1)}${showLevels(spine.head.levels)}`;
        return `${head}(${spine.args.map((a, k) => showCode(a, 0, d, spineArgPath(path, k, n))).join(', ')})`;
      }
      // Juxtaposition becomes a call: `f x y` is `f(x)(y)`, left-associative as before.
      return wrap(`${showCode(t.fn, 2, d, down(0))}(${showCode(t.arg, 0, d, down(1))})`, 2);
    }
    case 'lam': {
      const body = `{ ${showCode(t.body, 0, d, down(0))} }`;
      if (d?.bare.has(path.join('.'))) return wrap(`${t.param} => ${body}`, 0);
      const ann = showCode(t.type, 1, bareless(d));
      return wrap(`(${ann} ${t.param}) => ${body}`, 0);
    }
    case 'pi': {
      if (isArrow(t)) {
        return wrap(`${showCode(t.from, 2, d, down(0))} -> ${showCode(t.to, 1, d, down(1))}`, 1);
      }
      const body = `{ ${showCode(t.to, 0, d, down(1))} }`;
      const ann = showCode(t.from, 1, d, down(0));
      return wrap(`(${ann} ${t.param}) -> ${body}`, 0);
    }
  }
}

/**
 * Code reading as HTML: text escaped, focused subterm wrapped in `.term-focus`.
 *
 * The code view paints non-focus text muted and the focus red, so a box is unnecessary.
 */
export function htmlCode(t: Term, prec = 0, d?: Display, path: Path = []): string {
  const down = (i: number) => [...path, i];
  const wrap = (s: string, at: number) => (prec > at ? `(${s})` : s);
  let out: string;
  switch (t.t) {
    case 'sort':
      out = esc(showSort(t.level));
      break;
    case 'var':
      out = esc(t.name);
      break;
    case 'const': {
      if (isFormer(t.name)) {
        out = esc(`${t.name.slice(1)}${showLevels(t.levels)}`);
        break;
      }
      if (t.args.length === 0 && t.levels.length === 0 && d?.known.has(t.name)) {
        out = esc(t.name);
        break;
      }
      out = `${esc(t.name)}${esc(showLevels(t.levels))}(${t.args.map((a, i) => htmlCode(a, 0, d, down(i))).join(', ')})`;
      break;
    }
    case 'app': {
      const spine = formerSpine(t);
      const arity = spine ? d?.arities?.get(spine.head.name) : undefined;
      if (spine && (arity === undefined || spine.args.length === arity)) {
        const n = spine.args.length;
        const head = esc(`${spine.head.name.slice(1)}${showLevels(spine.head.levels)}`);
        out = `${head}(${spine.args.map((a, k) => htmlCode(a, 0, d, spineArgPath(path, k, n))).join(', ')})`;
        break;
      }
      out = wrap(`${htmlCode(t.fn, 2, d, down(0))}(${htmlCode(t.arg, 0, d, down(1))})`, 2);
      break;
    }
    case 'lam': {
      const body = `{ ${htmlCode(t.body, 0, d, down(0))} }`;
      if (d?.bare.has(path.join('.'))) {
        const head = markAnnHtml(esc(t.param), path, d);
        out = wrap(`${head} =&gt; ${body}`, 0);
      } else {
        const ann = htmlCode(t.type, 1, bareless(d));
        const head = markAnnHtml(`${ann} ${esc(t.param)}`, path, d);
        out = wrap(`(${head}) =&gt; ${body}`, 0);
      }
      break;
    }
    case 'pi': {
      if (isArrow(t)) {
        out = wrap(`${htmlCode(t.from, 2, d, down(0))} -&gt; ${htmlCode(t.to, 1, d, down(1))}`, 1);
      } else {
        const body = `{ ${htmlCode(t.to, 0, d, down(1))} }`;
        const ann = htmlCode(t.from, 1, d, down(0));
        const head = markAnnHtml(`${ann} ${esc(t.param)}`, path, d);
        out = wrap(`(${head}) -&gt; ${body}`, 0);
      }
      break;
    }
  }
  return markHtml(out, path, d);
}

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

export function showCodeHead(name: string, declared?: Type, levels: string[] = []): string {
  const lv = levels.length === 0 ? '' : `<${levels.join(', ')}>`;
  return declared ? `${showCode(declared)} ${name}${lv}` : `${name}${lv}`;
}

/** A term line as a small function declaration: params in, term out. */
export function showCodeLine(params: Param[], term: Term): string {
  if (params.length === 0) return showCode(term);
  // `Type X, Nat x |- body` reads as a header; the term is the body of the line.
  return `(${params.map(showCodeParam).join(', ')}) => { ${showCode(term)} }`;
}
