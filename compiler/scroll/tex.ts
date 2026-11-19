/**
 * Names and terms, as TeX.
 *
 * A name is set by what it looks like, which is the same rule in prose and in a term:
 *
 *   \l_1       one character   an italic variable          l_1
 *   \lambda_1  a LaTeX command the symbol it stands for    \lambda_1
 *   \lamb_1    anything else   upright text                \text{lamb}_1
 *
 * A single character is never looked up as a command, which is deliberate: `\P` is a command
 * in LaTeX, but a variable called `P` is far more likely than a pilcrow. Everything after the
 * first underscore is a subscript, set by the same three rules, so the `x_1` that reduction
 * invents when it has to rename a binder reads as the `x` it came from.
 */
import katex from 'katex';
import { con, v, type Term } from './term';

const KNOWN = new Map<string, boolean>();

/** Does KaTeX have a command of this name? Asked once per name, then remembered. */
function isCommand(name: string): boolean {
  const seen = KNOWN.get(name);
  if (seen !== undefined) return seen;
  let known: boolean;
  try {
    katex.renderToString(`\\${name}`, { throwOnError: true, output: 'html' });
    known = true;
  } catch {
    known = false;
  }
  KNOWN.set(name, known);
  return known;
}

/**
 * A name as TeX, by the three rules of the spec.
 *
 * `bold` adds weight without changing the shape, so a constant is set exactly as the same
 * name would be as a variable, only bold — which is the weight `@name` already carries in
 * prose. It applies to the subscript too, because the subscript is part of the name.
 */
export function texOfName(name: string, bold = false): string {
  const cut = name.indexOf('_');
  const base = cut < 0 ? name : name.slice(0, cut);
  const sub = cut < 0 ? '' : name.slice(cut + 1);
  const head =
    base.length === 0
      ? '\\_'
      : base.length === 1
        ? bold
          ? `\\boldsymbol{${base}}`
          : base
        : isCommand(base)
          ? bold
            ? `\\boldsymbol{\\${base}}`
            : `\\${base}`
          : bold
            ? `\\textbf{${base}}`
            : `\\text{${base}}`;
  return sub === '' ? head : `${head}_{${texOfName(sub, bold)}}`;
}

/**
 * A term, bracketed only where the reading would otherwise change. Application binds tighter
 * than a lambda and associates left, so `(\x x) y z` keeps one pair of brackets and `\x f x`
 * needs none.
 *
 * @param prec 0 admits a lambda, 1 excludes it, 2 is an atom
 */
export function texOfTerm(t: Term, prec = 0): string {
  switch (t.t) {
    case 'var':
      return texOfName(t.name);
    case 'lam': {
      const s = `\\lambda ${texOfName(t.param)}.${texOfTerm(t.body, 0)}`;
      return prec > 0 ? `(${s})` : s;
    }
    case 'const': {
      // A call carries its own brackets, so it is already an atom and never needs more.
      const args = t.args.map((a) => texOfTerm(a, 0)).join(',\\,');
      return `${texOfName(t.name, true)}(${args})`;
    }
    case 'app': {
      const s = `${texOfTerm(t.fn, 1)}\\,${texOfTerm(t.arg, 2)}`;
      return prec > 1 ? `(${s})` : s;
    }
  }
}

/**
 * One line of a derivation. The first has a phantom `=` in front of it, so every line of the
 * block starts its term at the same place.
 */
export const texOfStep = (t: Term, first: boolean) =>
  `${first ? '\\phantom{{}={}}' : '{}={}'}${texOfTerm(t)}`;

/**
 * A line of a derivation, as HTML.
 *
 * Inline rather than display mode, although the line is display maths: `displayMode` wraps
 * the output in a `.katex-display`, which both themes give a border, a background and
 * padding. A derivation is one box with several lines in it, not several boxes, so the box
 * belongs to the block and each line is plain. Throwing here would lose the whole note, so
 * KaTeX is told never to.
 */
export const renderStep = (t: Term, first: boolean) =>
  katex.renderToString(texOfStep(t, first), { displayMode: false, output: 'html', throwOnError: false });

/** Inline maths for a `\name` in prose. */
/** The head of a definition: the constant and the names it takes. */
export const renderHead = (name: string, params: string[]) =>
  katex.renderToString(texOfTerm(con(name, params.map(v))), {
    displayMode: false,
    output: 'html',
    throwOnError: false,
  });

export const renderName = (name: string) =>
  katex.renderToString(texOfName(name), { displayMode: false, output: 'html', throwOnError: false });
