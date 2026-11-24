/**
 * The Calculus of Constructions: one grammar, read at every level.
 *
 *   term : iden | "*" | "(" term ")" | term term | term "->" term
 *        | lambda typing term | quant typing term | const tuple
 *
 * A type is a term. `Nat`, `Nat -> Nat`, `*`, `\X : * X -> X`, `Nat -> *` and
 * `&n : Nat (Vec n)` are all built by the rules above, and what tells a term from a type
 * from a sort is not the shape but the type the thing has. That is what a pure type system
 * is, and it is the reason the λ-cube can add every dependency without adding any syntax.
 *
 * Three levels, each the type of the one below:
 *
 *   `zero`        a term, of type `Nat`
 *   `Nat`         a type, of the sort `*`
 *   `* -> *`      a kind, of the sort `$` — and so is `Nat -> *`
 *
 * `$` has no type and no place in the grammar: it is where the ladder stops, and because
 * nothing can be typed at it nothing can quantify over it either. It is printed in a
 * derivation and an error message, and nowhere an author can write it.
 *
 * `&x : A B` is the one binder, and it is a `pi`. What it means is settled by whether `x` is
 * used: a binder nothing uses is a function type and is written `A -> B`, and one the body
 * uses is dependent and is written `Πx:A.B` (with the annotation dropped only when it is
 * `*`). There is no second node for the arrow: `Nat -> B` and `&x : Nat B` are the same
 * term when `x` is dead, and α-equality makes them compare equal without being told to.
 *
 * Which pairs of sorts may be bound is the whole of what distinguishes the systems of the
 * cube, and `check.ts` holds all four — CoC.
 *
 * Reduction is beta and delta together, at every level. A constant whose definition is in Δ
 * is a redex like any other, so `@F(a, b)` steps to its right-hand side with the arguments
 * put in, and a bare name standing for a definition of no params steps to its body.
 * Substitution reaches into every annotation, which is what makes a dependent application
 * carry the argument into the codomain. CoC is strongly normalising, so both a term and a
 * type run out of steps.
 *
 * This module is the one place reduction is implemented, and it runs in two places: at build
 * time, to render the first line of a derivation, and in the browser, to produce the rest.
 * So it stays plain data and plain functions — a `Term` and a `Delta` are both JSON, which
 * is what lets the renderer hand them to the page and the page carry on from there.
 */
import { E, ScrollError } from './errors';
import { columnOf, type Token } from './tokens';

/** The two sorts. `*` is what a type has; `$` is what a kind has, and has none itself. */
export type Sort = '*' | '$';

export type Term =
  | { t: 'var'; name: string }
  | { t: 'sort'; s: Sort }
  | { t: 'lam'; param: string; type: Term; body: Term }
  /** `&x : from to`, which is an arrow when `to` never uses `x`. */
  | { t: 'pi'; param: string; from: Term; to: Term }
  | { t: 'app'; fn: Term; arg: Term }
  | { t: 'const'; name: string; args: Term[] };

/**
 * A term standing one level up. The same grammar; the name says which level is meant, which
 * is worth saying in a signature even though nothing enforces it but the checker.
 */
export type Type = Term;

export const v = (name: string): Term => ({ t: 'var', name });
export const lam = (param: string, type: Term, body: Term): Term => ({ t: 'lam', param, type, body });
export const pi = (param: string, from: Term, to: Term): Term => ({ t: 'pi', param, from, to });
export const app = (fn: Term, arg: Term): Term => ({ t: 'app', fn, arg });
export const con = (name: string, args: Term[]): Term => ({ t: 'const', name, args });

export const STAR: Term = { t: 'sort', s: '*' };
export const BOX: Term = { t: 'sort', s: '$' };

export const isSort = (t: Term): boolean => t.t === 'sort';
export const isStar = (t: Term): boolean => t.t === 'sort' && t.s === '*';

/**
 * The name a `&` binds when nothing is going to use it, which is what an arrow is.
 *
 * A name rather than nothing, because then there is one node and one rule for both. `_` is
 * writable, so a body could in principle use it; `isArrow` asks whether the body does, not
 * what the binder is called.
 */
const DEAD = '_';

export const arrow = (from: Term, to: Term): Term => pi(DEAD, from, to);

/** Whether a `&` is an arrow: its body never uses what it binds, so the name is dead. */
export const isArrow = (t: Extract<Term, { t: 'pi' }>): boolean => !occursFree(t.param, t.to);

/**
 * Whether a term is written as a **kind**: `*`, or a `&` / `->` whose body is one.
 * `* -> *` and `Nat -> *` are kinds; `Nat -> Nat` is not.
 *
 * Syntactic on purpose: the parser uses it to count how many arguments a name may take in
 * an annotation, before anything has been checked. A kind that is only a kind *after*
 * reduction — `F zero` for `F : Nat -> (* -> *)` — is not recognised here; the checker sees
 * those by deriving a sort, which is also what (form) now asks for.
 */
export function isKind(t: Term): boolean {
  if (t.t === 'sort') return t.s === '*';
  if (t.t === 'pi') return isKind(t.to);
  return false;
}

/**
 * The sort a well-formed type inhabits: `$` if it is a kind, `*` if it is a type, and
 * nothing at all for `$` itself, which is where the ladder stops.
 */
export const sortOf = (t: Term): Sort | undefined =>
  t.t === 'sort' && t.s === '$' ? undefined : isKind(t) ? '$' : '*';

/**
 * How far above a term something of this type stands: 0 a term, 1 a type, 2 a sort.
 *
 * A derivation shows what stands at its own level and leaves out what stands above it, the
 * way a term's derivation says nothing about the types in it. This is how it tells.
 */
export const levelOf = (type: Term): number =>
  type.t === 'sort' && type.s === '$' ? 2 : isKind(type) ? 1 : 0;

/**
 * The names a line has standing for types, with the kind each was given.
 *
 * The kind and not merely the name, because a kind says how many arguments a name takes,
 * and that is what settles where an annotation stops: in `\x : F Nat y` the `F` takes the
 * one argument its kind `* -> *` allows, and `y` is left to the body.
 */
export type Kinds = ReadonlyMap<string, Type>;

/** How many arguments a kind takes: the arrows down its right-hand side. */
export const arityOf = (kind: Type): number => (kind.t === 'pi' ? 1 + arityOf(kind.to) : 0);

/** A name with the type written for it: a param of a term line, or an entry of Γ. */
export interface Param {
  name: string;
  type: Type;
}

/**
 * What a constant stands for: the type declared for it, the params its term line took, and
 * that term — unless it has no term line, in which case it is an **axiom**, a constant of a
 * declared type that nothing says the value of, so it never unfolds.
 *
 * There is one kind of definition at every level. `@Nat : *` is an axiom whose type is the
 * sort, which is what declaring a base type is; `@List : * -> *` with a term line is a type
 * operator, and reads exactly as a term definition does.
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
export interface Definition {
  type: Type;
  params: Param[];
  body?: Term;
  faulty?: true;
}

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
  const reach = (name: string) => {
    const def = ctx.get(name);
    if (!def || name in into) return;
    into[name] = def;
    reachable(def.type, ctx, into);
    if (def.body) reachable(def.body, ctx, into);
  };
  switch (t.t) {
    case 'sort':
      return into;
    // A bare name is a type constant as often as it is a variable, and which it is was
    // settled when it was parsed. Looking it up is what tells them apart again.
    case 'var':
      reach(t.name);
      return into;
    case 'lam':
      reachable(t.type, ctx, into);
      return reachable(t.body, ctx, into);
    case 'pi':
      reachable(t.from, ctx, into);
      return reachable(t.to, ctx, into);
    case 'app':
      reachable(t.fn, ctx, into);
      return reachable(t.arg, ctx, into);
    case 'const':
      for (const a of t.args) reachable(a, ctx, into);
      reach(t.name);
      return into;
  }
}

/** Nodes in a term. Reduction can grow one without bound, so the caller watches this. */
export function size(t: Term): number {
  switch (t.t) {
    case 'var':
    case 'sort':
      return 1;
    case 'lam':
      return 1 + size(t.type) + size(t.body);
    case 'pi':
      return 1 + size(t.from) + size(t.to);
    case 'app':
      return 1 + size(t.fn) + size(t.arg);
    case 'const':
      return 1 + t.args.reduce((n, a) => n + size(a), 0);
  }
}

/**
 * The names a term uses but does not bind, annotations included.
 *
 * A type variable is a variable: `X` in `\x : X x` is free there exactly as `f` is free in
 * `f x`, and one substitution reaches both.
 */
export function freeVars(t: Term, into = new Set<string>(), bound: string[] = []): Set<string> {
  switch (t.t) {
    case 'sort':
      return into;
    case 'var':
      if (!bound.includes(t.name)) into.add(t.name);
      return into;
    case 'lam':
    case 'pi': {
      // The annotation stands outside the binder, so what it binds cannot reach into it.
      freeVars(t.t === 'lam' ? t.type : t.from, into, bound);
      bound.push(t.param);
      freeVars(t.t === 'lam' ? t.body : t.to, into, bound);
      bound.pop();
      return into;
    }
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
    case 'sort':
      return t;
    case 'var':
      return into.get(t.name) ?? t;
    case 'app':
      return app(substMany(t.fn, into), substMany(t.arg, into));
    case 'const':
      return con(
        t.name,
        t.args.map((a) => substMany(a, into)),
      );
    case 'lam':
    case 'pi': {
      const build = (param: string, left: Term, right: Term) =>
        t.t === 'lam' ? lam(param, left, right) : pi(param, left, right);
      const annot = substMany(t.t === 'lam' ? t.type : t.from, into);
      const inner = t.t === 'lam' ? t.body : t.to;

      // Whatever the binder shadows is out of reach inside it, so drop it and see what is left.
      const live = new Map(into);
      live.delete(t.param);
      const wanted = [...live.keys()].filter((x) => occursFree(x, inner));
      if (wanted.length === 0) return build(t.param, annot, inner);
      const live2 = new Map(wanted.map((x) => [x, live.get(x)!]));

      // If the binder is free in anything going in, it would catch it. Move the binder aside.
      const captures = [...live2.values()].some((a) => occursFree(t.param, a));
      if (!captures) return build(t.param, annot, substMany(inner, live2));

      const taken = freeVars(inner);
      for (const a of live2.values()) freeVars(a, taken);
      for (const x of live2.keys()) taken.add(x);
      const renamed = fresh(t.param, taken);
      const moved = substMany(inner, new Map([[t.param, v(renamed)]]));
      return build(renamed, annot, substMany(moved, live2));
    }
  }
}

/** `t[x := arg]`, renaming a binder that would otherwise capture a free name of `arg`. */
export const subst = (t: Term, x: string, arg: Term): Term => substMany(t, new Map([[x, arg]]));

/** The binders open over a point, innermost first. */
export type Bound = { name: string; up: Bound } | undefined;

const boundAt = (b: Bound, name: string, depth = 0): number | undefined =>
  !b ? undefined : b.name === name ? depth : boundAt(b.up, name, depth + 1);

/**
 * Equality up to the names of bound variables, so `ΠX.X -> X` is `ΠY.Y -> Y` and
 * `&x : Nat Nat` is `Nat -> Nat`.
 *
 * Two binders are the same when they were opened at the same point, which `depth` counts.
 * A free name stands for itself and is compared by name; a bound one is compared by the
 * depth it was bound at, which is what makes the name itself not matter.
 */
export function sameTerm(a: Term, b: Term, l: Bound = undefined, r: Bound = undefined): boolean {
  if (a.t === 'sort' || b.t === 'sort') return a.t === 'sort' && b.t === 'sort' && a.s === b.s;
  if (a.t === 'var' && b.t === 'var') {
    const i = boundAt(l, a.name);
    const j = boundAt(r, b.name);
    return i === undefined && j === undefined ? a.name === b.name : i === j;
  }
  if (a.t === 'app' && b.t === 'app') {
    return sameTerm(a.fn, b.fn, l, r) && sameTerm(a.arg, b.arg, l, r);
  }
  if (a.t === 'const' && b.t === 'const') {
    return (
      a.name === b.name &&
      a.args.length === b.args.length &&
      a.args.every((x, i) => sameTerm(x, b.args[i], l, r))
    );
  }
  if (a.t === 'lam' && b.t === 'lam') {
    return (
      sameTerm(a.type, b.type, l, r) &&
      sameTerm(a.body, b.body, { name: a.param, up: l }, { name: b.param, up: r })
    );
  }
  if (a.t === 'pi' && b.t === 'pi') {
    return (
      sameTerm(a.from, b.from, l, r) &&
      sameTerm(a.to, b.to, { name: a.param, up: l }, { name: b.param, up: r })
    );
  }
  return false;
}

/**
 * A term as plain text, for an error message, written the way it would be written by hand.
 *
 * Brackets go only where the reading would change: a binder is loosest, then the arrow,
 * then application. An annotation is written one step in, so an arrow in one stands bare
 * and a binder in one is bracketed, which is also what the parser asks for.
 *
 * @param prec 0 admits a binder, 1 an arrow, 2 an application, 3 an atom only
 */
export function showTerm(t: Term, prec = 0): string {
  const wrap = (s: string, at: number) => (prec > at ? `(${s})` : s);
  switch (t.t) {
    case 'sort':
      return t.s;
    case 'var':
      return t.name;
    case 'const':
      return `@${t.name}(${t.args.map((a) => showTerm(a)).join(', ')})`;
    case 'app':
      return wrap(`${showTerm(t.fn, 2)} ${showTerm(t.arg, 3)}`, 2);
    case 'lam':
      return wrap(`\\${t.param} : ${showTerm(t.type, 1)} ${showTerm(t.body)}`, 0);
    case 'pi':
      // Written the way the author would write it, since this is what an error message holds.
      return wrap(
        isArrow(t)
          ? `${showTerm(t.from, 2)} -> ${showTerm(t.to, 1)}`
          : `&${t.param} : ${showTerm(t.from, 1)} ${showTerm(t.to)}`,
        isArrow(t) ? 1 : 0,
      );
  }
}

/**
 * Unfold a constant from Δ, or nothing if it is an axiom, faulty, or of the wrong arity.
 *
 * Shared by the weak and the strong steps, because a constant is a redex on the same footing
 * in both: what changes is only whether anything *inside* a stuck one is touched.
 */
const unfold = (name: string, args: Term[], delta: Delta): Term | undefined => {
  const def = delta[name];
  // An ill-typed definition never unfolds, so nothing it would have put in the term can
  // reach anywhere. It is inert on exactly the footing an axiom is.
  if (!def || def.faulty || !def.body || def.params.length !== args.length) return undefined;
  return substMany(def.body, new Map(def.params.map((p, i) => [p.name, args[i]])));
};

/**
 * One **weak** step: contract a head redex, never under a binder and never inside an
 * argument. `undefined` when the term is already in weak-head normal form.
 *
 * This is what conversion asks for. A `&` or a `\` is already a head, so it is left alone —
 * even when its annotation or its body still holds a redex — and a stuck constant keeps the
 * arguments it was given. Only the spine is walked: an application contracts when its
 * function has become a lambda, and otherwise the function is reduced one weak step.
 */
export function weakOnce(t: Term, delta: Delta = {}, bound: string[] = []): Term | undefined {
  switch (t.t) {
    case 'sort':
    case 'lam':
    case 'pi':
      return undefined;
    case 'var':
      return bound.includes(t.name) ? undefined : unfold(t.name, [], delta);
    case 'app': {
      if (t.fn.t === 'lam') return subst(t.fn.body, t.fn.param, t.arg);
      const fn = weakOnce(t.fn, delta, bound);
      return fn && app(fn, t.arg);
    }
    case 'const':
      return unfold(t.name, t.args, delta);
  }
}

/** Reduce to a weak-head normal form: far enough to see the outer constructor. */
export function weak(t: Term, delta: Delta = {}, maxSteps = 500): Term {
  let here = t;
  for (let i = 0; i < maxSteps; i++) {
    const next = weakOnce(here, delta);
    if (!next) return here;
    here = next;
  }
  return here;
}

/** @deprecated Prefer `weak`; kept as the name the checker used first. */
export const whnf = weak;

/**
 * One step, beta or delta, leftmost-outermost, or `undefined` when the term is in normal
 * form.
 *
 * Normal order is the strategy that reaches a normal form whenever one exists. In λω every
 * well-typed term has one, so a derivation that type-checks is going to finish; the order
 * still matters for which normal form the steps pass through. It reduces under a binder and
 * into an annotation too, since a type can hold a redex now and an unreduced one would show
 * — that is what the derivation's left column asks for, and it is more than conversion needs.
 *
 * A constant is a redex on the same footing as an application of a lambda, so it unfolds
 * before anything inside its own arguments is touched. An **axiom** has no body, so it never
 * unfolds and sits in a normal form exactly like a free variable — which is the whole point
 * of declaring one.
 */
export function reduceOnce(t: Term, delta: Delta = {}, bound: string[] = []): Term | undefined {
  switch (t.t) {
    case 'sort':
      return undefined;
    // A name a binder opened stands for itself, whatever is defined further out.
    case 'var':
      return bound.includes(t.name) ? undefined : unfold(t.name, [], delta);
    case 'lam':
    case 'pi': {
      const annot = reduceOnce(t.t === 'lam' ? t.type : t.from, delta, bound);
      if (annot) return t.t === 'lam' ? lam(t.param, annot, t.body) : pi(t.param, annot, t.to);
      const inner = reduceOnce(t.t === 'lam' ? t.body : t.to, delta, [...bound, t.param]);
      if (!inner) return undefined;
      return t.t === 'lam' ? lam(t.param, t.type, inner) : pi(t.param, t.from, inner);
    }
    case 'app': {
      if (t.fn.t === 'lam') return subst(t.fn.body, t.fn.param, t.arg);
      const fn = reduceOnce(t.fn, delta, bound);
      if (fn) return app(fn, t.arg);
      const arg = reduceOnce(t.arg, delta, bound);
      return arg && app(t.fn, arg);
    }
    case 'const': {
      const done = unfold(t.name, t.args, delta);
      if (done) return done;
      for (let i = 0; i < t.args.length; i++) {
        const arg = reduceOnce(t.args[i], delta, bound);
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
 * lambda has its body, a `&` has what it ranges over and then its body, an application has
 * its function and then its argument, a call has its arguments. So a path through a `Deriv`
 * and a path through the `Term` it is about are the same path, which is what lets the
 * derivation point at the term it is derived from.
 */
export type Path = number[];

const childOf = (t: Term, i: number): Term | undefined =>
  t.t === 'lam' ? (i === 0 ? t.body : undefined)
  : t.t === 'pi' ? (i === 0 ? t.from : i === 1 ? t.to : undefined)
  : t.t === 'app' ? (i === 0 ? t.fn : i === 1 ? t.arg : undefined)
  : t.t === 'const' ? t.args[i]
  : undefined;

const withChild = (t: Term, i: number, c: Term): Term =>
  t.t === 'lam' ? lam(t.param, t.type, c)
  : t.t === 'pi' ? (i === 0 ? pi(t.param, c, t.to) : pi(t.param, t.from, c))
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
 * In λω this terminates, which is what lets a term be reduced where it is written rather
 * than a step at a time in the browser. Strong normalisation says a well-typed term stops;
 * it says nothing about how long it takes or how large it gets on the way, so two bounds
 * remain, and `cut` says whether one was hit.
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

/**
 * A pair of subterms (form) has decided must still be converted, under the binders open
 * over each side.
 */
export interface ConvGoal {
  a: Term;
  b: Term;
  l: Bound;
  r: Bound;
}

/**
 * Whether two weak-head normal forms share an outer **form**, and if so the subterms that
 * still have to convert.
 *
 * This is the structural half of conversion: same constructor, then the pieces. A binder
 * extends the bound lists so the names it opens compare by depth rather than by spelling;
 * a stuck constant compares its arguments; an application compares its function and its
 * argument. No reduction happens here — that is (weak)'s job — so two sides that only
 * agree after a further step are handed back as goals for (conv) to weak again.
 */
export function form(a: Term, b: Term, l: Bound = undefined, r: Bound = undefined): ConvGoal[] | undefined {
  if (a.t === 'sort' && b.t === 'sort') return a.s === b.s ? [] : undefined;
  if (a.t === 'var' && b.t === 'var') {
    const i = boundAt(l, a.name);
    const j = boundAt(r, b.name);
    return (i === undefined && j === undefined ? a.name === b.name : i === j) ? [] : undefined;
  }
  if (a.t === 'app' && b.t === 'app') {
    return [
      { a: a.fn, b: b.fn, l, r },
      { a: a.arg, b: b.arg, l, r },
    ];
  }
  if (a.t === 'const' && b.t === 'const') {
    if (a.name !== b.name || a.args.length !== b.args.length) return undefined;
    return a.args.map((arg, i) => ({ a: arg, b: b.args[i], l, r }));
  }
  if (a.t === 'lam' && b.t === 'lam') {
    return [
      { a: a.type, b: b.type, l, r },
      { a: a.body, b: b.body, l: { name: a.param, up: l }, r: { name: b.param, up: r } },
    ];
  }
  if (a.t === 'pi' && b.t === 'pi') {
    return [
      { a: a.from, b: b.from, l, r },
      { a: a.to, b: b.to, l: { name: a.param, up: l }, r: { name: b.param, up: r } },
    ];
  }
  return undefined;
}

/**
 * Definitional equality: (weak) both sides, match their (form), (conv) the pieces.
 *
 * With operators in the language a type can be written as a redex, so `(\X : * X) Nat` and
 * `Nat` are one type written two ways. Weak-head reduction is enough to see that, and is
 * what keeps conversion from walking under every binder of a large type that was never
 * asked about. λω is strongly normalising, so the loop terminates on well-typed sides.
 */
export function conv(
  a: Term,
  b: Term,
  delta: Delta = {},
  l: Bound = undefined,
  r: Bound = undefined,
): boolean {
  if (sameTerm(a, b, l, r)) return true;
  const left = weak(a, delta);
  const right = weak(b, delta);
  if (sameTerm(left, right, l, r)) return true;
  const goals = form(left, right, l, r);
  if (!goals) return false;
  return goals.every((g) => conv(g.a, g.b, delta, g.l, g.r));
}

/** @deprecated Prefer `conv`; the name the checker used first. */
export const convertible = conv;

/** The same term with the subterm at `path` reduced as far as it goes. */
export function normaliseAt(t: Term, path: Path, delta: Delta): { term: Term; cut: boolean } {
  const here = at(t, path);
  if (!here) return { term: t, cut: false };
  const { term, cut } = normalForm(here, delta);
  return { term: replaceAt(t, path, term), cut };
}

// -- the concrete syntax ---------------------------------------------------------------------

/** Where a term ran out, for an error message: after the `=`, inside brackets, after a `\`. */
type Where = 'term' | 'brackets' | 'lambda' | 'argument' | 'annotation';

const EMPTY: Record<Where, [string, string]> = {
  term: ['A term line with no term on it', 'Write a term after the "=", as in "= \\x x"'],
  brackets: ['Nothing between the brackets', 'Write a term inside them, or delete them'],
  lambda: ['A binder with nothing to bind over', 'Write the body after it, as in "\\x : Nat x"'],
  argument: ['An argument with nothing in it', 'Write a term in it, or take the comma out'],
  annotation: ['A ":" with no type after it', 'Write the type after it, as in ": Nat" or ": Nat -> Nat"'],
};

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/**
 * One recursive descent over one grammar, with one thing to settle that the grammar does not:
 * where an annotation stops.
 *
 * `\x : Nat f x` has to read `Nat` as the type and `f x` as the body, and with juxtaposition
 * at both levels there is nothing in the shape to say so. What says so is that a type is
 * made of names that were *declared* or *bound* as types, and nothing here is inferred, so
 * by the time a name is read it is already settled which it is. An annotation therefore
 * takes a word only while the next one could start a type, and stops at the first that
 * cannot — which is where the body begins.
 *
 * A `\` cannot start one, so a lambda after an annotation is the body rather than more of
 * the type. Inside brackets it can, because a bracket says where it ends by itself.
 */
class TermParser {
  private i = 0;
  /** Names standing for types here, with their kinds: the line's params, then the binders. */
  private readonly kinds = new Map<string, Type>();
  /** Names a binder over a term has taken over, so that they are not types any more. */
  private readonly shadowed = new Set<string>();
  /** Whether what is being read is an annotation, which is what stops it early. */
  private annot = false;

  constructor(
    private readonly toks: Token[],
    private readonly at: Token | undefined,
    private readonly ctx: Context | undefined,
    kinds: Kinds = new Map(),
  ) {
    for (const [name, kind] of kinds) this.kinds.set(name, kind);
  }

  /**
   * Whether an annotation has to be one: with no context nothing can be told apart, so
   * nothing is checked and nothing is greedy either.
   */
  private get strict(): boolean {
    return this.annot && this.ctx !== undefined;
  }

  /** The kind a name stands at, if it stands for a type at all. */
  private kindOf(name: string): Type | undefined {
    if (this.shadowed.has(name)) return undefined;
    const here = this.kinds.get(name);
    if (here) return here;
    const def = this.ctx?.get(name);
    return def && def.params.length === 0 && isKind(def.type) ? def.type : undefined;
  }

  /** A name is a type when a binder here opened it, or a definition declares one. */
  private isType(name: string): boolean {
    return this.ctx !== undefined && this.kindOf(name) !== undefined;
  }

  /**
   * A name standing for a term here: a binder whose annotation was not a kind, so it was
   * shadowed as a type, or a definition that is not itself a type.
   */
  private isTermName(name: string): boolean {
    if (this.ctx === undefined) return false;
    if (this.shadowed.has(name)) return true;
    const def = this.ctx.get(name);
    return def !== undefined && !(def.params.length === 0 && isKind(def.type));
  }

  /**
   * How many arguments the word at `i` may take, which is what says where an application
   * inside an annotation stops. A kind is written out like everything else, so this is
   * counted rather than worked out: `F` of kind `* -> *` takes one and no more.
   *
   * Anything that is not a name has no kind written anywhere, so it takes what it can get.
   */
  private arityAt(i: number): number {
    const t = this.toks[i];
    if (t?.kind === 'star') return 0;
    if (t?.kind === 'iden' || t?.kind === 'const') {
      const kind = this.kindOf(t.value);
      return kind ? arityOf(kind) : 0;
    }
    return Infinity;
  }

  /**
   * Whether what starts at `i` could be a type, which is what decides where an annotation
   * stops. A bracket is decided by what it opens, and a binder only inside one.
   */
  private startsType(i: number, bracketed = false): boolean {
    const t = this.toks[i];
    if (!t) return false;
    switch (t.kind) {
      case 'all':
      case 'star':
        return true;
      case 'lambda':
        return bracketed;
      case 'iden':
        return this.isType(t.value);
      case 'const':
        return this.isType(t.value);
      case 'open':
        return this.startsType(i + 1, true);
      default:
        return false;
    }
  }

  /**
   * Whether what starts at `i` may stand as an argument in an annotation spine.
   *
   * Broader than `startsType`: a dependent index is a term — a variable, a call, a
   * bracketed term — and must be accepted in `Vec n` and `Vec @zero()` alike.
   */
  private startsArg(i: number): boolean {
    const t = this.toks[i];
    if (!t) return false;
    switch (t.kind) {
      case 'iden':
      case 'const':
      case 'open':
      case 'star':
      case 'all':
      case 'lambda':
        return true;
      default:
        return false;
    }
  }

  /** Read something with the annotation rule on or off, and put it back as it was. */
  private scoped<T>(annot: boolean, f: () => T): T {
    const was = this.annot;
    this.annot = annot;
    try {
      return f();
    } finally {
      this.annot = was;
    }
  }

  /** Read something with `name` standing for what `type` makes it, and then not. */
  private under<T>(name: string, type: Term | undefined, f: () => T): T {
    const had = { kind: this.kinds.get(name), shadow: this.shadowed.has(name) };
    if (type && isKind(type)) {
      this.kinds.set(name, type);
      this.shadowed.delete(name);
    } else {
      this.shadowed.add(name);
      this.kinds.delete(name);
    }
    try {
      return f();
    } finally {
      this.kinds.delete(name);
      this.shadowed.delete(name);
      if (had.kind) this.kinds.set(name, had.kind);
      if (had.shadow) this.shadowed.add(name);
    }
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

  /** Application, and then the arrows over it. `->` groups to the right. */
  private sequence(what: Where, at: Token | undefined): Term {
    const left = this.application(what, at);
    const next = this.toks[this.i];
    if (next?.kind !== 'arrow') return left;
    this.i++;
    return arrow(left, this.sequence(what, next));
  }

  /** Words up to the end of the context, folded left: `f g x` is `(f g) x`. */
  private application(what: Where, at: Token | undefined): Term {
    const parts: Term[] = [];
    let cap = Infinity;
    while (this.i < this.toks.length) {
      const kind = this.toks[this.i].kind;
      if (kind === 'close' || kind === 'comma' || kind === 'arrow') break;
      // An annotation takes the arguments its head's kind says it takes and no more.
      // Those arguments may be terms — `Vec n` and `Vec @zero()` are types indexed by
      // terms — so a spine stops at the arity, or at a token that cannot be an argument
      // (`=`, a comma, …). A binder head has unknown arity and is already a complete atom,
      // so the second check is what stops the line at the `=` of a term line.
      if (this.annot && parts.length > 0 && (parts.length > cap || !this.startsArg(this.i))) break;
      // A name gets as far as `atom`, which has more to say about one than this does.
      if (this.strict && parts.length === 0 && this.toks[this.i].kind !== 'iden' && !this.startsType(this.i)) {
        const t = this.toks[this.i];
        throw new ScrollError(
          E.BAD_TYPE,
          `"${t.value}" is not a type`,
          t.line,
          columnOf(t),
          t.end + 1,
          'A type is a declared name, an arrow, a "&" over a type or a term, or "*"',
        );
      }
      if (parts.length === 0) cap = this.arityAt(this.i);
      parts.push(this.atom());
    }
    if (parts.length === 0) {
      const [message, hint] = EMPTY[what];
      const line = at?.line ?? 1;
      throw new ScrollError(E.EMPTY_TERM, message, line, at ? columnOf(at) : 1, at?.end ? at.end + 1 : undefined, hint);
    }
    return parts.reduce(app);
  }

  /** The `: type` on a binder, with the name it binds shadowed: nothing annotates itself. */
  private binding(name: string, sigil: Token): Term {
    const colon = this.toks[this.i];
    if (colon?.kind !== 'colon') {
      const [message, hint] =
        sigil.kind === 'all'
          ? [`"&${name}" with no type after it`, `Write what it ranges over, as in "&${name} : * ..." over a type, or "&${name} : Nat ..." over a term`]
          : [`The binder "${name}" has no type on it`, `Write it as "\\${name} : Nat", since nothing in the language is inferred`];
      throw new ScrollError(
        sigil.kind === 'all' ? E.BAD_TYPE : E.MISSING_TYPE,
        message,
        sigil.line,
        columnOf(sigil),
        sigil.end + 1,
        hint,
      );
    }
    this.i++;
    return this.under(name, undefined, () => this.scoped(true, () => this.sequence('annotation', colon)));
  }

  /** That a call names a constant in scope, and takes as many arguments as it has params. */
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
    if (def.params.length === 0 && isKind(def.type)) {
      throw new ScrollError(
        E.WRONG_SORT,
        `"@${at.value}" is a type, and a type is written as its name`,
        at.line,
        columnOf(at),
        at.end + 1,
        `Write it as "${at.value}", with no brackets after it`,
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
      out.push(this.scoped(false, () => this.sequence('argument', this.toks[this.i] ?? open)));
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
      case 'star':
        this.i++;
        return STAR;
      case 'iden': {
        this.i++;
        // In an annotation a name is ordinarily a type. A term variable is allowed too,
        // because a kind may be indexed by a term: in `Vec n` the `n` is the same `n` a
        // binder opened, and refusing it would make dependency unwritable.
        if (this.strict && !this.isType(t.value) && !this.isTermName(t.value)) {
          throw new ScrollError(
            E.UNKNOWN_TYPE,
            `"${t.value}" is not a type anything in scope declares`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Declare it above with "@${t.value} : *", or spell the name as it was declared`,
          );
        }
        return v(t.value);
      }
      case 'open': {
        this.i++;
        const inner = this.scoped(false, () => this.sequence('brackets', t));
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
      case 'lambda':
      case 'all': {
        this.i++;
        const type = this.binding(t.value, t);
        // A binder's body is everything left in its context, so it runs as far right as it
        // can — and inside an annotation that context is the annotation, which is what
        // stops a `&` in one from reading on past the type it was written in.
        const body = this.under(t.value, type, () => this.sequence('lambda', t));
        return t.kind === 'lambda' ? lam(t.value, type, body) : pi(t.value, type, body);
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
          'A term is made of names, brackets, application, "\\" and "&" binders, "*" and calls',
        );
    }
  }

  /** A type starting where the parser stands, stopping where it stops being one. */
  type(from: number): { type: Type; next: number } {
    this.i = from;
    const at = this.toks[from - 1] ?? this.toks[from];
    const type = this.scoped(true, () => this.sequence('annotation', at));
    return { type, next: this.i };
  }
}

/**
 * A term, from the words after the `=`.
 *
 * `at` is what to point at when there is nothing there to parse. `ctx`, when given, is what
 * the constants in the term are checked against — a term line hands one over, so that a call
 * to something undefined is an error there, while prose mentioning `@Name` is only prose.
 * `kinds` are the names the line's own params opened as types, with the kind each was
 * opened at, which is what lets a word in the line be read as one.
 */
export const parseTerm = (
  toks: Token[],
  at?: Token,
  ctx?: Context,
  kinds?: Kinds,
): Term => new TermParser(toks, at, ctx, kinds).parse();

/**
 * A type starting at `toks[i]`, with the index of the first token past it.
 *
 * The type is taken as far right as it goes and stops at the first word that could not be
 * part of one, which is what lets a type sit in front of a term with no bracket between
 * them, as in `\x : Nat -> Nat f x`.
 */
export const parseTypeAt = (
  toks: Token[],
  i: number,
  at: Token,
  ctx?: Context,
  kinds?: Kinds,
): { type: Type; next: number } => new TermParser(toks, at, ctx, kinds).type(i);
