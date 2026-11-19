/**
 * The untyped lambda calculus: the term grammar, and one beta step at a time.
 *
 *   term : iden | "(" term ")" | term term | lambda term
 *
 * Application associates to the left, so `f g x` is `(f g) x`, and a lambda's body is the
 * rest of its context, so `\x f x` is `λx.(f x)` and `(\x f) x` is the way to stop it.
 *
 * This module is the one place reduction is implemented, and it runs in two places: at build
 * time, to render the first line of a derivation, and in the browser, to produce the rest.
 * So it stays plain data and plain functions — a `Term` is JSON, which is what lets the
 * renderer hand one to the page and the page carry on from it.
 */
import { E, ScrollError } from './errors';
import { columnOf, type Token } from './tokens';

export type Term =
  | { t: 'var'; name: string }
  | { t: 'lam'; param: string; body: Term }
  | { t: 'app'; fn: Term; arg: Term };

export const v = (name: string): Term => ({ t: 'var', name });
export const lam = (param: string, body: Term): Term => ({ t: 'lam', param, body });
export const app = (fn: Term, arg: Term): Term => ({ t: 'app', fn, arg });

/** Nodes in a term. Reduction can grow one without bound, so the caller watches this. */
export function size(t: Term): number {
  switch (t.t) {
    case 'var':
      return 1;
    case 'lam':
      return 1 + size(t.body);
    case 'app':
      return 1 + size(t.fn) + size(t.arg);
  }
}

export function freeVars(t: Term, into = new Set<string>(), bound: string[] = []): Set<string> {
  switch (t.t) {
    case 'var':
      if (!bound.includes(t.name)) into.add(t.name);
      return into;
    case 'lam':
      bound.push(t.param);
      freeVars(t.body, into, bound);
      bound.pop();
      return into;
    case 'app':
      freeVars(t.fn, into, bound);
      freeVars(t.arg, into, bound);
      return into;
  }
}

const occursFree = (name: string, t: Term): boolean => freeVars(t).has(name);

/**
 * A name like the one given that nothing in `taken` uses. `x` becomes `x_1`, and an `x_1`
 * already in the way becomes `x_2` rather than `x_1_1`, which is why the renderer sets a
 * trailing `_digits` as a subscript: a freshened name reads as the variable it came from.
 */
function fresh(name: string, taken: Set<string>): string {
  const base = name.replace(/_\d+$/, '');
  for (let i = 1; ; i++) {
    const candidate = `${base}_${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** `t[x := arg]`, renaming a binder that would otherwise capture a free name of `arg`. */
export function subst(t: Term, x: string, arg: Term): Term {
  switch (t.t) {
    case 'var':
      return t.name === x ? arg : t;
    case 'app':
      return app(subst(t.fn, x, arg), subst(t.arg, x, arg));
    case 'lam': {
      // The binder shadows `x`, so there is nothing of `x` left inside to replace.
      if (t.param === x) return t;
      if (!occursFree(x, t.body)) return t;
      if (occursFree(t.param, arg)) {
        const taken = freeVars(arg, freeVars(t.body));
        taken.add(x);
        const renamed = fresh(t.param, taken);
        return lam(renamed, subst(subst(t.body, t.param, v(renamed)), x, arg));
      }
      return lam(t.param, subst(t.body, x, arg));
    }
  }
}

/**
 * One beta step, leftmost-outermost, or `undefined` when the term is in normal form.
 *
 * Normal order is the strategy that reaches a normal form whenever one exists, so a reader
 * scrolling through a derivation sees it terminate in every case where it can. It reduces
 * under a lambda too, which is why `\x (\y y) x` takes a step rather than counting as done.
 */
export function reduceOnce(t: Term): Term | undefined {
  switch (t.t) {
    case 'var':
      return undefined;
    case 'lam': {
      const body = reduceOnce(t.body);
      return body && lam(t.param, body);
    }
    case 'app': {
      if (t.fn.t === 'lam') return subst(t.fn.body, t.fn.param, t.arg);
      const fn = reduceOnce(t.fn);
      if (fn) return app(fn, t.arg);
      const arg = reduceOnce(t.arg);
      return arg && app(t.fn, arg);
    }
  }
}

// -- the concrete syntax ---------------------------------------------------------------------

/** Where a term ran out, for an error message: after the `=`, inside brackets, after a `\`. */
type Context = 'term' | 'brackets' | 'lambda';

const EMPTY: Record<Context, [string, string]> = {
  term: ['A term line with no term on it', 'Write a term after the "=", as in "= \\x x"'],
  brackets: ['Nothing between the brackets', 'Write a term inside them, or delete them'],
  lambda: ['A binder with nothing to bind over', 'Write the body after it, as in "\\x x"'],
};

class TermParser {
  private i = 0;

  constructor(
    private readonly toks: Token[],
    private readonly at: Token | undefined,
  ) {}

  parse(): Term {
    const term = this.sequence('term', this.at ?? this.toks[0]);
    const rest = this.toks[this.i];
    if (rest) {
      throw new ScrollError(
        E.UNEXPECTED_CLOSE,
        'A closing bracket with nothing open to close',
        rest.line,
        columnOf(rest),
        rest.end + 1,
      );
    }
    return term;
  }

  /** Words up to the end of the context, folded left: `f g x` is `(f g) x`. */
  private sequence(what: Context, at: Token | undefined): Term {
    const parts: Term[] = [];
    while (this.i < this.toks.length && this.toks[this.i].kind !== 'close') parts.push(this.atom());
    if (parts.length === 0) {
      const [message, hint] = EMPTY[what];
      const line = at?.line ?? 1;
      throw new ScrollError(E.EMPTY_TERM, message, line, at ? columnOf(at) : 1, at?.end ? at.end + 1 : undefined, hint);
    }
    return parts.reduce(app);
  }

  private atom(): Term {
    const t = this.toks[this.i];
    switch (t.kind) {
      case 'iden':
        this.i++;
        return v(t.value);
      case 'open': {
        this.i++;
        const inner = this.sequence('brackets', t);
        if (this.toks[this.i]?.kind !== 'close') {
          throw new ScrollError(
            E.UNCLOSED_GROUP,
            'An opening bracket with no closing bracket on the line',
            t.line,
            columnOf(t),
            t.end + 1,
          );
        }
        this.i++;
        return inner;
      }
      case 'lambda': {
        this.i++;
        // A binder's body is everything left in its context, so it runs as far right as it can.
        return lam(t.value, this.sequence('lambda', t));
      }
      default:
        throw new ScrollError(
          E.NOT_A_TERM,
          `"${t.raw}" is not something a term can contain`,
          t.line,
          columnOf(t),
          t.end + 1,
          'A term is made of names, brackets, application and "\\" binders, and nothing else',
        );
    }
  }
}

/**
 * @param toks the tokens of a term line, the leading `=` already dropped
 * @param at   the `=` itself, to point at when the line turns out to hold no term
 */
export const parseTerm = (toks: Token[], at?: Token): Term => new TermParser(toks, at).parse();
