/**
 * The simply typed lambda calculus: the term grammar, and one step at a time.
 *
 *   term : iden | "(" term ")" | term term | lambda typing term | const tuple
 *
 * Application associates to the left, so `f g x` is `(f g) x`, and a lambda's body is the
 * rest of its context, so `\x : A f x` is `λx:A.(f x)` and `(\x : A f) x` is the way to stop
 * it. A constant is always written with its brackets, `@F(a, b)` or `@zero()`, which is what
 * makes it self-delimiting and therefore never in need of brackets around it.
 *
 * Every binder carries its type, because nothing here is inferred. `check.ts` is what reads
 * those types; this module only carries them.
 *
 * Reduction is beta and delta together. A constant whose definition is in Δ is a redex like
 * any other: `@F(a, b)` steps to its right-hand side with the arguments put in for the
 * parameters, all at once. Leftmost-outermost order runs over both kinds, so a constant
 * unfolds before its own arguments are touched.
 *
 * This module is the one place reduction is implemented, and it runs in two places: at build
 * time, to render the first line of a derivation, and in the browser, to produce the rest.
 * So it stays plain data and plain functions — a `Term` and a `Delta` are both JSON, which
 * is what lets the renderer hand them to the page and the page carry on from there.
 */
import { E, ScrollError } from './errors';
import { columnOf, type Token } from './tokens';
import { parseTypeAt, type KnownType, type Type } from './type';

export type Term =
  | { t: 'var'; name: string }
  | { t: 'lam'; param: string; type: Type; body: Term }
  | { t: 'app'; fn: Term; arg: Term }
  | { t: 'const'; name: string; args: Term[] };

export const v = (name: string): Term => ({ t: 'var', name });
export const lam = (param: string, type: Type, body: Term): Term => ({ t: 'lam', param, type, body });
export const app = (fn: Term, arg: Term): Term => ({ t: 'app', fn, arg });
export const con = (name: string, args: Term[]): Term => ({ t: 'const', name, args });

/** A name with the type written for it: a param of a term line, or an entry of Γ. */
export interface Param {
  name: string;
  type: Type;
}

/**
 * What a constant stands for.
 *
 * A `type` definition is `@Nat : *`, which declares a base type and nothing else. A `term`
 * definition has the type that was declared for it, the params its term line took, and that
 * term — unless it has no term line, in which case it is an **axiom**: a constant of a
 * declared type that nothing says the value of, so it never unfolds.
 *
 * The declared type is the type of the body, not of the constant as a function. A call
 * supplies the params and has the declared type, which is why an axiom, having no params,
 * is nullary and gets its arrows from its own type instead.
 *
 * `faulty` marks a definition whose term does not have the type its head declared. It stays
 * in scope, because taking it out would report a call to it as a name nobody wrote, which is
 * not what went wrong. Nothing may be built on it: a call to one has no type, and it never
 * unfolds, so one bad definition cannot be quietly spent elsewhere.
 */
export type Definition =
  | { sort: 'type' }
  | { sort: 'term'; type: Type; params: Param[]; body?: Term; faulty?: true };

/**
 * The constants in scope, by name. Plain JSON, because the browser needs it too.
 *
 * A definition with no type written on it is not in here at all: there is nothing to check
 * a call to it against, so a term that calls it has called something undefined.
 */
export type Delta = Record<string, Definition>;

/** Somewhere to look a constant up: a `Delta` while reducing, a scope while parsing. */
export interface Context {
  get(name: string): Definition | undefined;
}

/**
 * The definitions a term can reach, directly or through the ones it reaches.
 *
 * A term block carries this rather than everything in scope, because it is what the browser
 * needs to go on reducing and nothing more. It is also finite for the same reason the
 * language is not recursive: a definition only ever reaches ones that came before it.
 */
export function reachable(t: Term, ctx: Context, into: Delta = {}): Delta {
  switch (t.t) {
    case 'var':
      return into;
    case 'lam':
      return reachable(t.body, ctx, into);
    case 'app':
      reachable(t.fn, ctx, into);
      return reachable(t.arg, ctx, into);
    case 'const': {
      for (const a of t.args) reachable(a, ctx, into);
      const def = ctx.get(t.name);
      if (def && !(t.name in into)) {
        into[t.name] = def;
        // An axiom has no body to reach any further through.
        if (def.sort === 'term' && def.body) reachable(def.body, ctx, into);
      }
      return into;
    }
  }
}

/** Nodes in a term. Reduction can grow one without bound, so the caller watches this. */
export function size(t: Term): number {
  switch (t.t) {
    case 'var':
      return 1;
    case 'lam':
      return 1 + size(t.body);
    case 'app':
      return 1 + size(t.fn) + size(t.arg);
    case 'const':
      return 1 + t.args.reduce((n, a) => n + size(a), 0);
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
    case 'const':
      // The name of a constant is not a variable; only its arguments hold any.
      for (const a of t.args) freeVars(a, into, bound);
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

/**
 * `t[x₁ := a₁, …]`, all at once, renaming a binder that would otherwise capture a free name
 * of something being substituted in.
 *
 * All at once rather than one after another: a constant takes its arguments together, and
 * doing them in turn would let the second substitution reach into what the first put there.
 */
export function substMany(t: Term, into: Map<string, Term>): Term {
  if (into.size === 0) return t;
  switch (t.t) {
    case 'var':
      return into.get(t.name) ?? t;
    case 'app':
      return app(substMany(t.fn, into), substMany(t.arg, into));
    case 'const':
      return con(
        t.name,
        t.args.map((a) => substMany(a, into)),
      );
    case 'lam': {
      // Whatever the binder shadows is out of reach inside it, so drop it and see what is left.
      const live = new Map(into);
      live.delete(t.param);
      const wanted = [...live.keys()].filter((x) => occursFree(x, t.body));
      if (wanted.length === 0) return t;
      const live2 = new Map(wanted.map((x) => [x, live.get(x)!]));

      // If the binder is free in anything going in, it would catch it. Move the binder aside.
      const captures = [...live2.values()].some((a) => occursFree(t.param, a));
      if (!captures) return lam(t.param, t.type, substMany(t.body, live2));

      const taken = freeVars(t.body);
      for (const a of live2.values()) freeVars(a, taken);
      for (const x of live2.keys()) taken.add(x);
      const renamed = fresh(t.param, taken);
      return lam(
        renamed,
        t.type,
        substMany(substMany(t.body, new Map([[t.param, v(renamed)]])), live2),
      );
    }
  }
}

/** `t[x := arg]`, renaming a binder that would otherwise capture a free name of `arg`. */
export const subst = (t: Term, x: string, arg: Term): Term => substMany(t, new Map([[x, arg]]));

/**
 * One step, beta or delta, leftmost-outermost, or `undefined` when the term is in normal
 * form.
 *
 * Normal order is the strategy that reaches a normal form whenever one exists. In the simply
 * typed calculus every well-typed term has one, so a derivation that type-checks is going to
 * finish; the order still matters for which normal form the steps pass through. It reduces
 * under a lambda too, which is why `\x : A (\y : A y) x` takes a step rather than counting
 * as done.
 *
 * A constant is a redex on the same footing as an application of a lambda, so it unfolds
 * before anything inside its own arguments is touched. An **axiom** has no body, so it never
 * unfolds and sits in a normal form exactly like a free variable — which is the whole point
 * of declaring one.
 */
export function reduceOnce(t: Term, delta: Delta = {}): Term | undefined {
  switch (t.t) {
    case 'var':
      return undefined;
    case 'lam': {
      const body = reduceOnce(t.body, delta);
      return body && lam(t.param, t.type, body);
    }
    case 'app': {
      if (t.fn.t === 'lam') return subst(t.fn.body, t.fn.param, t.arg);
      const fn = reduceOnce(t.fn, delta);
      if (fn) return app(fn, t.arg);
      const arg = reduceOnce(t.arg, delta);
      return arg && app(t.fn, arg);
    }
    case 'const': {
      const def = delta[t.name];
      // An ill-typed definition never unfolds, so nothing it would have put in the term can
      // reach anywhere. It is inert on exactly the footing an axiom is.
      if (def?.sort === 'term' && !def.faulty && def.body && def.params.length === t.args.length) {
        return substMany(def.body, new Map(def.params.map((p, i) => [p.name, t.args[i]])));
      }
      for (let i = 0; i < t.args.length; i++) {
        const arg = reduceOnce(t.args[i], delta);
        if (arg) return con(t.name, t.args.map((a, j) => (j === i ? arg : a)));
      }
      return undefined;
    }
  }
}

/**
 * A path to a subterm, as indices into the children a node has.
 *
 * The children are the premises the typing rules take, in the order they take them: a
 * lambda has its body, an application has its function and then its argument, a call has
 * its arguments. So a path through a `Deriv` and a path through the `Term` it is about are
 * the same path, which is what lets the derivation point at the term it is derived from.
 */
export type Path = number[];

const childOf = (t: Term, i: number): Term | undefined =>
  t.t === 'lam' ? (i === 0 ? t.body : undefined)
  : t.t === 'app' ? (i === 0 ? t.fn : i === 1 ? t.arg : undefined)
  : t.t === 'const' ? t.args[i]
  : undefined;

const withChild = (t: Term, i: number, c: Term): Term =>
  t.t === 'lam' ? lam(t.param, t.type, c)
  : t.t === 'app' ? (i === 0 ? app(c, t.arg) : app(t.fn, c))
  : t.t === 'const' ? con(t.name, t.args.map((a, j) => (j === i ? c : a)))
  : t;

/** The subterm a path leads to, or nothing if the term has changed shape under it. */
export function at(t: Term, path: Path): Term | undefined {
  let here: Term | undefined = t;
  for (const i of path) {
    if (!here) return undefined;
    here = childOf(here, i);
  }
  return here;
}

/** The same term with the subterm at `path` replaced. Everything else is shared. */
export function replaceAt(t: Term, path: Path, by: Term): Term {
  if (path.length === 0) return by;
  const [i, ...rest] = path;
  const child = childOf(t, i);
  return child ? withChild(t, i, replaceAt(child, rest, by)) : t;
}

/**
 * Reduce to a normal form.
 *
 * In the simply typed calculus this terminates, which is what lets a term be reduced where
 * it is written rather than a step at a time in the browser. Strong normalisation says a
 * well-typed term stops; it says nothing about how long it takes or how large it gets on
 * the way, so two bounds remain, and `cut` says whether one was hit.
 */
export function normalForm(
  t: Term,
  delta: Delta = {},
  maxSteps = 500,
  maxNodes = 20_000,
): { term: Term; cut: boolean } {
  let here = t;
  for (let i = 0; i < maxSteps; i++) {
    const next = reduceOnce(here, delta);
    if (!next) return { term: here, cut: false };
    // One step can square a term, so the size is checked before it is ever kept.
    if (size(next) > maxNodes) return { term: here, cut: true };
    here = next;
  }
  return { term: here, cut: true };
}

/** The same term with the subterm at `path` reduced as far as it goes. */
export function normaliseAt(
  t: Term,
  path: Path,
  delta: Delta,
): { term: Term; cut: boolean } {
  const here = at(t, path);
  if (!here) return { term: t, cut: false };
  const { term, cut } = normalForm(here, delta);
  return { term: replaceAt(t, path, term), cut };
}

// -- the concrete syntax ---------------------------------------------------------------------

/** Where a term ran out, for an error message: after the `=`, inside brackets, after a `\`. */
type Where = 'term' | 'brackets' | 'lambda' | 'argument';

const EMPTY: Record<Where, [string, string]> = {
  term: ['A term line with no term on it', 'Write a term after the "=", as in "= \\x x"'],
  brackets: ['Nothing between the brackets', 'Write a term inside them, or delete them'],
  lambda: ['A binder with nothing to bind over', 'Write the body after it, as in "\\x : Nat x"'],
  argument: ['An argument with nothing in it', 'Write a term in it, or take the comma out'],
};

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

class TermParser {
  private i = 0;

  constructor(
    private readonly toks: Token[],
    private readonly at: Token | undefined,
    private readonly ctx: Context | undefined,
  ) {}

  /** A type name is in scope when some `@Name : *` declared it. Unchecked without a context. */
  private get known(): KnownType | undefined {
    const ctx = this.ctx;
    return ctx && ((name: string) => ctx.get(name)?.sort === 'type');
  }

  parse(): Term {
    const term = this.sequence('term', this.at ?? this.toks[0]);
    const rest = this.toks[this.i];
    if (rest) {
      const [code, message] =
        rest.kind === 'comma'
          ? [E.NOT_A_TERM, 'A comma outside a call, where there is nothing for it to separate']
          : [E.UNEXPECTED_CLOSE, 'A closing bracket with nothing open to close'];
      throw new ScrollError(code, message, rest.line, columnOf(rest), rest.end + 1);
    }
    return term;
  }

  /** Words up to the end of the context, folded left: `f g x` is `(f g) x`. */
  private sequence(what: Where, at: Token | undefined): Term {
    const parts: Term[] = [];
    while (this.i < this.toks.length) {
      const kind = this.toks[this.i].kind;
      if (kind === 'close' || kind === 'comma') break;
      parts.push(this.atom());
    }
    if (parts.length === 0) {
      const [message, hint] = EMPTY[what];
      const line = at?.line ?? 1;
      throw new ScrollError(E.EMPTY_TERM, message, line, at ? columnOf(at) : 1, at?.end ? at.end + 1 : undefined, hint);
    }
    return parts.reduce(app);
  }

  /** That a call names a term constant in scope, and takes as many arguments as it has params. */
  private check(at: Token, got: number) {
    if (!this.ctx) return;
    const def = this.ctx.get(at.value);
    if (!def) {
      throw new ScrollError(
        E.UNKNOWN_CONSTANT,
        `"@${at.value}" is not defined anywhere this term can see`,
        at.line,
        columnOf(at),
        at.end + 1,
        `Define it above with "@${at.value} : <type>", or spell the name as it was defined`,
      );
    }
    if (def.sort === 'type') {
      throw new ScrollError(
        E.WRONG_SORT,
        `"@${at.value}" is a type, and a term is what belongs here`,
        at.line,
        columnOf(at),
        at.end + 1,
        `Use "${at.value}" after a ":" to give something that type`,
      );
    }
    const want = def.params.length;
    if (want !== got) {
      throw new ScrollError(
        E.BAD_ARITY,
        `"@${at.value}" takes ${count(want, 'argument')}, and was given ${got}`,
        at.line,
        columnOf(at),
        at.end + 1,
        want === 0
          ? `Call it as "@${at.value}()"; an axiom takes nothing, and its arrows apply it instead`
          : `Call it as "@${at.value}(${def.params.map((p) => p.name).join(', ')})"`,
      );
    }
  }

  /**
   * The arguments of a call, the `(` already consumed: `()` is none, and otherwise each
   * argument is a term of its own, so a call can nest.
   */
  private args(open: Token): Term[] {
    if (this.toks[this.i]?.kind === 'close') {
      this.i++;
      return [];
    }
    const out: Term[] = [];
    for (;;) {
      out.push(this.sequence('argument', this.toks[this.i] ?? open));
      const next = this.toks[this.i];
      if (next?.kind === 'comma') {
        this.i++;
        continue;
      }
      if (next?.kind !== 'close') {
        throw new ScrollError(
          E.UNCLOSED_GROUP,
          'An opening bracket with no closing bracket on the line',
          open.line,
          columnOf(open),
          open.end + 1,
        );
      }
      this.i++;
      return out;
    }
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
        const colon = this.toks[this.i];
        if (colon?.kind !== 'colon') {
          throw new ScrollError(
            E.MISSING_TYPE,
            `The binder "${t.value}" has no type on it`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Write it as "\\${t.value} : Nat", since nothing in the language is inferred`,
          );
        }
        const { type, next } = parseTypeAt(this.toks, this.i + 1, colon, this.known);
        this.i = next;
        // A binder's body is everything left in its context, so it runs as far right as it can.
        return lam(t.value, type, this.sequence('lambda', t));
      }
      case 'const': {
        const open = this.toks[this.i + 1];
        if (!open || open.kind !== 'open' || open.start !== t.end) {
          throw new ScrollError(
            E.CALL_NEEDS_ARGS,
            `"@${t.value}" is a constant, so it has to be called`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Write its arguments straight after the name, as in "@${t.value}(x)", or "@${t.value}()" if it takes none`,
          );
        }
        this.i += 2;
        const args = this.args(open);
        this.check(t, args.length);
        return con(t.value, args);
      }
      default:
        throw new ScrollError(
          E.NOT_A_TERM,
          `"${t.raw}" is not something a term can contain`,
          t.line,
          columnOf(t),
          t.end + 1,
          'A term is made of names, brackets, application, "\\" binders and calls, and nothing else',
        );
    }
  }
}

/**
 * @param toks the tokens of a term line, the leading `=` already dropped
 * @param at   the `=` itself, to point at when the line turns out to hold no term
 */
/**
 * A term, from the words after the `=`.
 *
 * `at` is what to point at when there is nothing there to parse. `ctx`, when given, is what
 * the constants in the term are checked against — a term line hands one over, so that a call
 * to something undefined is an error there, while prose mentioning `@Name` is only prose.
 */
export const parseTerm = (toks: Token[], at?: Token, ctx?: Context): Term =>
  new TermParser(toks, at, ctx).parse();
