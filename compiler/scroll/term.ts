/**
 * An Extended Calculus of Constructions with Lean-style explicit universe levels.
 *
 *   level  : number | level "+" number | "max" levels | "imax" levels | iden
 *   levels : "<" level ("," level)* ">"
 *   sort   : "Prop" | "Type" levels | "Sort" levels   // Type/Sort: exactly 1 level
 *   term   : iden | sort | "(" term ")" | term term | term "->" term
 *          | lambda typing term | quant typing term | const levels? tuple
 *          | ind levels? tuple?
 *   const  : "@" iden member?
 *   member : "." iden
 *   ind    : "$" iden
 *   defn   : const levels? typing (NEWLINE quote)?
 *   inductive : ind levels? ihead-params* typing (NEWLINE quote)
 *
 * An inductive `$I` puts three kinds of constant in Δ: the type former under `$I` (an axiom
 * of type `&params. &indices. Sort`), the recursor under `I`, and each constructor under
 * `I.c`. A former is a `const` node like any other; `$I<ℓ>(a, b)` is that node applied.
 *
 * Sorts are stored as a **Sort-level** `Level` (Lean-style): Prop = 0, Type<ℓ> = ℓ+1.
 * Definitional: `Sort<0> ≡ Prop`, `Sort<n+1> ≡ Type<n>`. Universes are cumulative on
 * concrete numerals; with level parameters comparison is conservative.
 *
 * Pi-types live at `Sort(imax u v)` where u,v are the Sort-levels of domain and codomain —
 * impredicative into Prop (`imax(_, 0) = 0`) and predicative elsewhere.
 *
 * Reduction is beta and delta together, at every level. This module stays plain data and
 * plain functions — a `Term` and a `Delta` are both JSON.
 */
import { E, ScrollError } from './errors';
import { columnOf, type Token } from './tokens';

/**
 * A universe level expression.
 *
 * Internally, a sort is always a Sort-level: Prop is `0`, `Type<ℓ>` is `ℓ+1`.
 */
export type Level =
  | { l: 'num'; n: number }
  | { l: 'param'; name: string }
  | { l: 'add'; base: Level; n: number }
  | { l: 'max'; a: Level; b: Level }
  | { l: 'imax'; a: Level; b: Level };

export type Term =
  | { t: 'var'; name: string }
  /** A universe at the given Sort-level. */
  | { t: 'sort'; level: Level }
  | { t: 'lam'; param: string; type: Term; body: Term }
  /** `&x : from to`, which is an arrow when `to` never uses `x`. */
  | { t: 'pi'; param: string; from: Term; to: Term }
  | { t: 'app'; fn: Term; arg: Term }
  | { t: 'const'; name: string; levels: Level[]; args: Term[] };

/**
 * A term standing one level up. The same grammar; the name says which level is meant, which
 * is worth saying in a signature even though nothing enforces it but the checker.
 */
export type Type = Term;

/** @deprecated Prefer Sort-level `Level`; kept for call sites that still say "Sort". */
export type Sort = Level;

export const v = (name: string): Term => ({ t: 'var', name });
export const lam = (param: string, type: Term, body: Term): Term => ({ t: 'lam', param, type, body });
export const pi = (param: string, from: Term, to: Term): Term => ({ t: 'pi', param, from, to });
export const app = (fn: Term, arg: Term): Term => ({ t: 'app', fn, arg });
export const con = (name: string, args: Term[], levels: Level[] = []): Term => ({
  t: 'const',
  name,
  levels,
  args,
});

export const lvl = (n: number): Level => ({ l: 'num', n });
export const sortAt = (level: Level): Term => ({ t: 'sort', level });
/** Prop — Sort-level 0. */
export const PROP: Term = sortAt(lvl(0));
/** `Type<i>` — stored as Sort-level `i+1`. */
export const typeUniv = (i: number): Term => sortAt(lvl(i + 1));
/** The smallest Type universe — written `Type<0>`. */
export const TYPE0: Term = typeUniv(0);

export const isSort = (t: Term): boolean => t.t === 'sort';

/** Fold numerals in `+`/`max`; simplify `imax` when the second argument is a numeral. */
export function normalizeLevel(level: Level): Level {
  switch (level.l) {
    case 'num':
    case 'param':
      return level;
    case 'add': {
      const base = normalizeLevel(level.base);
      if (level.n === 0) return base;
      if (base.l === 'num') return lvl(base.n + level.n);
      if (base.l === 'add') return { l: 'add', base: base.base, n: base.n + level.n };
      return { l: 'add', base, n: level.n };
    }
    case 'max': {
      const a = normalizeLevel(level.a);
      const b = normalizeLevel(level.b);
      if (a.l === 'num' && b.l === 'num') return lvl(Math.max(a.n, b.n));
      if (levelEq(a, b)) return a;
      return { l: 'max', a, b };
    }
    case 'imax': {
      const a = normalizeLevel(level.a);
      const b = normalizeLevel(level.b);
      if (b.l === 'num' && b.n === 0) return lvl(0);
      if (b.l === 'num' && b.n > 0) return normalizeLevel({ l: 'max', a, b });
      return { l: 'imax', a, b };
    }
  }
}

export function levelEq(a: Level, b: Level): boolean {
  const x = normalizeLevel(a);
  const y = normalizeLevel(b);
  if (x.l !== y.l) return false;
  switch (x.l) {
    case 'num':
      return y.l === 'num' && x.n === y.n;
    case 'param':
      return y.l === 'param' && x.name === y.name;
    case 'add':
      return y.l === 'add' && x.n === y.n && levelEq(x.base, y.base);
    case 'max':
    case 'imax':
      return y.l === x.l && levelEq(x.a, y.a) && levelEq(x.b, y.b);
  }
}

/**
 * Cumulativity on levels, decided structurally after normalizing. Sound for every assignment
 * of the parameters, and conservative: `false` means "not provably", not "never".
 *
 *   equal levels; `0 ≤ ℓ`; numerals by value; `a ≤ x+b` when `a ≤ b`;
 *   `x+a ≤ x+b` when `a ≤ b` (`x` itself being `x+0`);
 *   `max(a,b) ≤ c` when both are; `ℓ ≤ max(a,b)` when `ℓ` is below either;
 *   `imax(a,b) ≤ c` when both are; `ℓ ≤ imax(a,b)` when `ℓ ≤ b`.
 */
export function levelLeq(a: Level, b: Level): boolean {
  const x = normalizeLevel(a);
  const y = normalizeLevel(b);
  if (levelEq(x, y)) return true;
  if (x.l === 'num' && x.n === 0) return true;
  if (x.l === 'max' || x.l === 'imax') return levelLeq(x.a, y) && levelLeq(x.b, y);
  if (y.l === 'max') return levelLeq(x, y.a) || levelLeq(x, y.b);
  if (y.l === 'imax' && levelLeq(x, y.b)) return true;
  if (x.l === 'num' && y.l === 'num') return x.n <= y.n;
  if (x.l === 'num' && y.l === 'add') return x.n <= y.n;
  const [xb, xn] = x.l === 'add' ? [x.base, x.n] : [x, 0];
  const [yb, yn] = y.l === 'add' ? [y.base, y.n] : [y, 0];
  return xn <= yn && xb.l !== 'num' && levelEq(xb, yb);
}

/**
 * Whether a Sort-level is provably not 0, whatever its parameters are: so the sort is a
 * `Type` and never `Prop`. A parameter alone may be 0, so it is not.
 */
export function levelNeverZero(level: Level): boolean {
  const n = normalizeLevel(level);
  switch (n.l) {
    case 'num':
      return n.n > 0;
    case 'param':
      return false;
    case 'add':
      return n.n > 0 || levelNeverZero(n.base);
    case 'max':
      return levelNeverZero(n.a) || levelNeverZero(n.b);
    case 'imax':
      return levelNeverZero(n.b);
  }
}

export const isProp = (t: Term): boolean => t.t === 'sort' && levelEq(t.level, lvl(0));
export const isTypeUniv = (t: Term, i?: number): boolean => {
  if (t.t !== 'sort') return false;
  const n = normalizeLevel(t.level);
  if (n.l !== 'num' || n.n < 1) return false;
  return i === undefined || n.n === i + 1;
};

/** Substitute level parameters in a level expression. */
export function substLevel(level: Level, into: Map<string, Level>): Level {
  switch (level.l) {
    case 'num':
      return level;
    case 'param':
      return into.get(level.name) ?? level;
    case 'add':
      return { l: 'add', base: substLevel(level.base, into), n: level.n };
    case 'max':
      return { l: 'max', a: substLevel(level.a, into), b: substLevel(level.b, into) };
    case 'imax':
      return { l: 'imax', a: substLevel(level.a, into), b: substLevel(level.b, into) };
  }
}

/** Walk a term and substitute level parameters in every sort and every const's levels. */
export function substLevels(t: Term, into: Map<string, Level>): Term {
  if (into.size === 0) return t;
  switch (t.t) {
    case 'var':
      return t;
    case 'sort':
      return { t: 'sort', level: substLevel(t.level, into) };
    case 'app':
      return app(substLevels(t.fn, into), substLevels(t.arg, into));
    case 'const':
      return con(
        t.name,
        t.args.map((a) => substLevels(a, into)),
        t.levels.map((l) => substLevel(l, into)),
      );
    case 'lam':
      return lam(t.param, substLevels(t.type, into), substLevels(t.body, into));
    case 'pi':
      return pi(t.param, substLevels(t.from, into), substLevels(t.to, into));
  }
}

/** A level as plain text: `0`, `u`, `u+1`, `max<a,b>`, `imax<a,b>`. */
export function showLevel(level: Level): string {
  const n = normalizeLevel(level);
  switch (n.l) {
    case 'num':
      return String(n.n);
    case 'param':
      return n.name;
    case 'add':
      return `${showLevel(n.base)}+${n.n}`;
    case 'max':
      return `max<${showLevel(n.a)}, ${showLevel(n.b)}>`;
    case 'imax':
      return `imax<${showLevel(n.a)}, ${showLevel(n.b)}>`;
  }
}

/** Levels in angle brackets, or empty when there are none. */
export const showLevels = (levels: Level[]): string =>
  levels.length === 0 ? '' : `<${levels.map(showLevel).join(', ')}>`;

/**
 * Prefer `Prop` / `Type<ℓ>` spellings; fall back to `Sort<ℓ>`.
 *
 * Sort-level 0 is Prop; a successor Sort-level is Type of the predecessor.
 */
export function showSort(level: Level): string {
  const n = normalizeLevel(level);
  if (n.l === 'num' && n.n === 0) return 'Prop';
  if (n.l === 'num' && n.n >= 1) return `Type<${n.n - 1}>`;
  if (n.l === 'add' && n.n >= 1) {
    const pred = n.n === 1 ? n.base : ({ l: 'add', base: n.base, n: n.n - 1 } satisfies Level);
    return `Type<${showLevel(pred)}>`;
  }
  return `Sort<${showLevel(n)}>`;
}

/**
 * The Sort-level a Pi inhabits: `imax` of the domain and codomain Sort-levels.
 *
 * Impredicative into Prop (`imax(_, 0) → 0`); predicative `max` when the codomain is positive.
 */
export function formSort(u: Level, v: Level): Level {
  return normalizeLevel({ l: 'imax', a: u, b: v });
}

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
 * Whether a term is written as a **universe or kind**: a sort, or a `&` / `->` whose body
 * is one. `Type -> Type` and `Nat -> Type` are kinds; `Nat -> Nat` is not.
 *
 * Syntactic on purpose: the parser uses it to count how many arguments a name may take in
 * an annotation, before anything has been checked.
 */
export function isKind(t: Term): boolean {
  if (t.t === 'sort') return true;
  if (t.t === 'pi') return isKind(t.to);
  return false;
}

/**
 * How far above a term something of this type stands: 0 a type of a term, 1 a universe or
 * kind. A derivation shows what stands at its own level and leaves out what stands above.
 */
export const levelOf = (type: Term): number => (isKind(type) ? 1 : 0);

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
 * One constructor of an inductive family, as stored on the recursor for ι.
 *
 * `fields` are the arguments after the family's parameters. A field is recursive when its
 * type is exactly the family at its own levels and parameters, `$I<ℓ…>(params, recIndices)`;
 * no other occurrence of the family is accepted. Every index term is written in the
 * vocabulary of the parameters and the fields before it.
 */
export interface CtorSpec {
  /** Full Δ name, e.g. `Nat.zero`. */
  name: string;
  /** Non-parameter fields of the constructor, in order, under names fresh for the recursor. */
  fields: {
    name: string;
    type: Type;
    recursive: boolean;
    /** Binders of a strictly positive arrow-recursive field (`&x:A … $I(P, recIndices)`). */
    recParams: Param[];
    recIndices: Term[];
  }[];
  /** The index arguments of the constructor's result type. */
  resultIndices: Term[];
}

/**
 * What a constant stands for: the type declared for it, the params its term line took, and
 * that term — unless it has no term line, in which case it is an **axiom**, a constant of a
 * declared type that nothing says the value of, so it never unfolds.
 *
 * There is one kind of definition at every level. `@Nat : Type<0>` is an axiom whose type is
 * a universe, which is what declaring a base type is; `@List : Type<0> -> Type<0>` with a term
 * line is a type operator, and reads exactly as a term definition does. Universe polymorphism
 * is written with explicit level parameters: `@id<u> : &X : Sort<u> X -> X`.
 *
 * An inductive `$Vec` is three kinds of entry, none of them special to the rules: the type
 * former is an axiom under `$Vec` (so `$Vec<u>(A, n)` is a call of no params, applied), the
 * recursor is a definition with params and no body under `Vec`, and each constructor is an
 * axiom under `Vec.nil`, `Vec.cons`. What makes the recursor reduce is `recursorOf`.
 *
 * The declared type is the type of the body, not of the constant as a function. A call
 * supplies the levels and the params and has the declared type, which is why an axiom,
 * having no params, is nullary and gets its arrows from its own type instead.
 *
 * `faulty` marks a definition whose term does not have the type its head declared. It stays
 * in scope, because taking it out would report a call to it as a name nobody wrote, which is
 * not what went wrong. Nothing may be built on it: a call to one has no type, and it never
 * unfolds, so one bad definition cannot be quietly spent elsewhere.
 */
export interface Definition {
  type: Type;
  params: Param[];
  /** Universe level parameter names; empty when the definition is not universe-polymorphic. */
  levels: string[];
  body?: Term;
  faulty?: true;
  /**
   * ι data on a recursor. Its params are, in order: the family's parameters, the motive, one
   * method per constructor, the indices, and the major premise.
   */
  recursorOf?: {
    /** Names of the family's parameters, as the recursor's first params (none for Nat). */
    paramNames: string[];
    /** How many indices the family has (0 for Nat and List, 1 for Vec). */
    indexCount: number;
    /** Universe level parameter names the family itself takes; the recursor may add a motive one. */
    levelNames: string[];
    ctors: CtorSpec[];
  };
  /** Marks a constructor constant for documentation / tooling. */
  ctorOf?: { inductive: string; index: number };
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
    for (const p of def.params) reachable(p.type, ctx, into);
    if (def.body) reachable(def.body, ctx, into);
    // A recursor's constructors are part of its ι story — pull them in so reduction can see them.
    if (def.recursorOf) for (const c of def.recursorOf.ctors) reach(c.name);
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
        t.levels,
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
  if (a.t === 'sort' || b.t === 'sort') {
    return a.t === 'sort' && b.t === 'sort' && levelEq(a.level, b.level);
  }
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
      a.levels.length === b.levels.length &&
      a.levels.every((x, i) => levelEq(x, b.levels[i])) &&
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

/** Whether a constant's name is an inductive's type former, which Δ keeps under `$I`. */
export const isFormer = (name: string): boolean => name.startsWith('$');

/**
 * A type former on its own: the bare name when it takes no levels, which is how `Nat` and
 * `List Nat` have always been written, and `$Vec<u>` when it does.
 */
export const showFormer = (t: Extract<Term, { t: 'const' }>): string =>
  t.levels.length === 0 ? t.name.slice(1) : `${t.name}${showLevels(t.levels)}`;

/**
 * A type former with levels, applied: written `$Vec<u>(A, n)` rather than by juxtaposition,
 * since that is how it is written at a use site. One without levels is left to the ordinary
 * application printer, so `List Nat` stays as it was.
 */
export function formerSpine(t: Term): { head: Extract<Term, { t: 'const' }>; args: Term[] } | undefined {
  if (t.t !== 'app') return undefined;
  const { head, args } = peelApps(t);
  return head.t === 'const' && isFormer(head.name) && head.levels.length > 0 ? { head, args } : undefined;
}

/** The path to the `k`-th of `n` arguments of an application spine rooted at `path`. */
export const spineArgPath = (path: Path, k: number, n: number): Path => [
  ...path,
  ...Array<number>(n - 1 - k).fill(0),
  1,
];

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
      return showSort(t.level);
    case 'var':
      return t.name;
    case 'const':
      if (isFormer(t.name)) return showFormer(t);
      return `@${t.name}${showLevels(t.levels)}(${t.args.map((a) => showTerm(a)).join(', ')})`;
    case 'app': {
      const spine = formerSpine(t);
      if (spine) return `${showFormer(spine.head)}(${spine.args.map((a) => showTerm(a)).join(', ')})`;
      return wrap(`${showTerm(t.fn, 2)} ${showTerm(t.arg, 3)}`, 2);
    }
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
const unfold = (name: string, args: Term[], delta: Delta, levels: Level[] = []): Term | undefined => {
  const def = delta[name];
  // An ill-typed definition never unfolds, so nothing it would have put in the term can
  // reach anywhere. It is inert on exactly the footing an axiom is.
  if (!def || def.faulty || !def.body || def.params.length !== args.length) return undefined;
  if (def.levels.length !== levels.length) return undefined;
  const body =
    def.levels.length === 0
      ? def.body
      : substLevels(def.body, new Map(def.levels.map((n, i) => [n, levels[i]])));
  return substMany(body, new Map(def.params.map((p, i) => [p.name, args[i]])));
};

/** Peel a left-nested application spine into its head and arguments. */
export function peelApps(t: Term): { head: Term; args: Term[] } {
  const args: Term[] = [];
  let head = t;
  while (head.t === 'app') {
    args.unshift(head.arg);
    head = head.fn;
  }
  return { head, args };
}

/** Apply `fn` to each argument in turn. */
export const applyArgs = (fn: Term, args: Term[]): Term => args.reduce(app, fn);

/** Fold a telescope back into a Π-type. */
export const piTelescope = (params: Param[], result: Term): Term =>
  params.reduceRight((t, p) => pi(p.name, p.type, t), result);

/** Fold a telescope back into a λ-abstraction. */
export const lamTelescope = (params: Param[], body: Term): Term =>
  params.reduceRight((t, p) => lam(p.name, p.type, t), body);

/** Whether the constant `name` occurs anywhere in `t`. */
export function mentions(t: Term, name: string): boolean {
  switch (t.t) {
    case 'var':
    case 'sort':
      return false;
    case 'lam':
      return mentions(t.type, name) || mentions(t.body, name);
    case 'pi':
      return mentions(t.from, name) || mentions(t.to, name);
    case 'app':
      return mentions(t.fn, name) || mentions(t.arg, name);
    case 'const':
      return t.name === name || t.args.some((a) => mentions(a, name));
  }
}

/** `name` itself when nothing in `taken` uses it, and otherwise the first free `name_k`. */
const unused = (name: string, taken: Set<string>): string => (taken.has(name) ? fresh(name, taken) : name);

/**
 * The leading Π binders of `t` and what they land on, each binder under a name that nothing
 * in `taken` uses (which is then taken too). A dead `_` is named `base`. A renamed binder is
 * renamed in the rest of the telescope as well, so the result says the same thing.
 */
function openTelescope(t: Term, taken: Set<string>, base: string): { params: Param[]; result: Term } {
  const params: Param[] = [];
  let here = t;
  while (here.t === 'pi') {
    const name = unused(here.param === DEAD ? base : here.param, taken);
    taken.add(name);
    params.push({ name, type: here.from });
    here = name === here.param ? here.to : subst(here.to, here.param, v(name));
  }
  return { params, result: here };
}

/** What a constructor line wrote: its full name, its type, and the line to point at. */
export interface CtorLine {
  name: string;
  type: Type;
  line: number;
}

/** An inductive head and its constructor lines, which is everything elaboration reads. */
export interface InductiveSpec {
  /** The family's name without the sigil: `Vec`. */
  name: string;
  levels: string[];
  params: Param[];
  /** Everything after the head's colon: the indices as a Π telescope, ending in a sort. */
  typing: Type;
  ctors: CtorLine[];
  /** The head's line, to point at when the head itself is wrong. */
  line: number;
  /**
   * The Sort-level a field type lives at, under the params and the fields before it. The
   * checker is what knows, and it cannot be imported here; without it the universe check of
   * the fields is skipped.
   */
  sortOf?: (ctx: Param[], type: Type) => Level | undefined;
}

export interface Elaborated {
  /** The type former, for Δ under `$Name`. */
  former: Definition;
  /** The constructors, for Δ under `Name.ctor`. */
  ctors: { name: string; def: Definition }[];
  /** The recursor, for Δ under `Name`. */
  recursor: Definition;
  /** The indices, under the names the recursor binds them with. */
  indices: Param[];
  /** The Sort-level the family lands in. */
  sort: Level;
}

/**
 * The Δ entries of an inductive family, after checking that its constructors are ones the
 * recursor can be built for.
 *
 * Registers nothing itself. Three things are checked, each with its own code: that every
 * constructor builds the family at its own levels and parameters (`S042`); that the family
 * occurs in a field only as the whole of it, a direct recursive field (`S043`); and that no
 * field lives in a universe above the family's own (`S044`), which is what keeps `$U : Type<0>`
 * with `@U.mk : Type<0> -> $U` from being `Type : Type`. The last is skipped into Prop, which
 * is impredicative.
 *
 * A family whose sort is not provably a `Type` eliminates only into Prop, and its recursor
 * takes no motive level. That is the conservative half of Lean's rule; see SPEC §6.
 */
export function elaborateInductive(spec: InductiveSpec): Elaborated {
  const { name, levels, params, typing, ctors, line } = spec;
  const former = `$${name}`;
  const paramNames = params.map((p) => p.name);
  const levelArgs: Level[] = levels.map((n) => ({ l: 'param', name: n }));

  // Names written anywhere in the declaration, which nothing invented here may capture.
  const written = new Set(paramNames);
  freeVars(typing, written);
  for (const c of ctors) freeVars(c.type, written);

  const { params: indices, result } = openTelescope(typing, new Set(written), 'i');
  if (result.t !== 'sort') {
    throw new ScrollError(
      E.BAD_TYPE,
      `the head of "$${name}" has to end in a sort, and ends in ${showTerm(result)}`,
      line,
      1,
      undefined,
      'Write it as "$Nat : Type<0>", or with indices as "$Vec<u> (A : Type<u>) : $Nat -> Type<u>"',
    );
  }
  const sort = result.level;
  const indexCount = indices.length;
  const intoProp = !levelNeverZero(sort);
  const isPropItself = levelEq(sort, lvl(0));
  const shape = `${showFormer(con(former, [], levelArgs))}${
    paramNames.length + indexCount === 0
      ? ''
      : `(${[...paramNames, ...indices.map(() => '…')].join(', ')})`
  }`;

  /** The index arguments of `t` if it is the family at its own levels and params, exactly. */
  const familyArgs = (t: Term): Term[] | undefined => {
    const { head, args } = peelApps(t);
    if (head.t !== 'const' || head.name !== former || head.args.length !== 0) return undefined;
    if (head.levels.length !== levels.length) return undefined;
    if (!head.levels.every((l, i) => levelEq(l, levelArgs[i]))) return undefined;
    if (args.length !== paramNames.length + indexCount) return undefined;
    if (!paramNames.every((p, i) => args[i].t === 'var' && (args[i] as { name: string }).name === p)) {
      return undefined;
    }
    return args.slice(paramNames.length);
  };

  const occurrence = (c: CtorLine, where: string): never => {
    throw new ScrollError(
      E.BAD_RECURSIVE_OCCURRENCE,
      `"$${name}" occurs in ${where} of "@${c.name}" in a non-strictly-positive position`,
      c.line,
      1,
      undefined,
      `A recursive field must be ${shape} or a strictly positive arrow ending in ${shape} (not in a domain, nested inside another type, or in an index)`,
    );
  };

  const specs: CtorSpec[] = [];
  const fieldNames = new Set<string>();
  for (const c of ctors) {
    const taken = new Set(paramNames);
    freeVars(c.type, taken);
    const { params: fields, result: built } = openTelescope(c.type, taken, 'a');
    const resultIndices = familyArgs(built);
    if (!resultIndices) {
      throw new ScrollError(
        E.BAD_CTOR_RESULT,
        `"@${c.name}" has to build ${shape}, and builds ${showTerm(built)}`,
        c.line,
        1,
        undefined,
        `A constructor ends in the family at its own levels${paramNames.length ? ` and its parameters ${paramNames.join(', ')}, in order` : ''}; only the indices may vary`,
      );
    }
    if (resultIndices.some((r) => mentions(r, former))) occurrence(c, 'an index of the result');

    const specFields: CtorSpec['fields'] = [];
    fields.forEach((f, k) => {
      fieldNames.add(f.name);
      // A recursive field is either `$I<ℓ…>(params, idx)` directly, or a strictly positive
      // arrow telescope `&x₁:A₁ … &xₖ:Aₖ $I<ℓ…>(params, idx)` where `$I` does not occur in
      // any domain `Aᵢ` or in any index.
      const { params: recParams, result: fieldTarget } = openTelescope(f.type, new Set(taken), 'x');
      const recIndices = familyArgs(fieldTarget);
      const recursive =
        recIndices !== undefined &&
        !recParams.some((p) => mentions(p.type, former)) &&
        !recIndices.some((r) => mentions(r, former));
      if (!recursive && mentions(f.type, former)) occurrence(c, `the field "${f.name}"`);
      if (recursive) {
        for (const p of recParams) fieldNames.add(p.name);
      }
      if (!isPropItself && spec.sortOf) {
        const at = spec.sortOf([...params, ...fields.slice(0, k)], f.type);
        if (at && !levelLeq(at, sort)) {
          throw new ScrollError(
            E.CTOR_UNIVERSE,
            `the field "${f.name}" of "@${c.name}" lives in ${showSort(at)}, above "$${name}" in ${showSort(sort)}`,
            c.line,
            1,
            undefined,
            `A field may live no higher than the family it builds; declare "$${name}" in a higher universe, or make the field a parameter`,
          );
        }
      }
      specFields.push({
        name: f.name,
        type: f.type,
        recursive,
        recParams: recursive ? recParams : [],
        recIndices: recursive ? recIndices : [],
      });
    });
    specs.push({ name: c.name, fields: specFields, resultIndices });
  }

  // Every name the recursor invents has to be free of everything it is written next to.
  const taken = new Set([...written, ...indices.map((i) => i.name), ...fieldNames]);
  const take = (want: string) => {
    const got = unused(want, taken);
    taken.add(got);
    return got;
  };
  const motive = take('m');
  const major = take('x');
  const methods = specs.map((s) => take(`h_${s.name.slice(name.length + 1)}`));
  const motiveLevel = intoProp ? undefined : unused('v', new Set(levels));

  const applied = (idx: Term[]) =>
    applyArgs(con(former, [], levelArgs), [...paramNames.map((p) => v(p)), ...idx]);
  const indexVars = indices.map((i) => v(i.name));
  const motiveSort = motiveLevel === undefined ? PROP : sortAt({ l: 'param', name: motiveLevel });
  const motiveType = piTelescope(indices, arrow(applied(indexVars), motiveSort));

  const methodParams: Param[] = specs.map((s, j) => {
    const tel: Param[] = [];
    for (const f of s.fields) {
      tel.push({ name: f.name, type: f.type });
      if (f.recursive) {
        const appliedField = applyArgs(v(f.name), f.recParams.map((p) => v(p.name)));
        const ihType = piTelescope(f.recParams, applyArgs(v(motive), [...f.recIndices, appliedField]));
        tel.push({ name: take(`ih_${f.name}`), type: ihType });
      }
    }
    const target = applyArgs(con(s.name, [], levelArgs), [
      ...paramNames.map((p) => v(p)),
      ...s.fields.map((f) => v(f.name)),
    ]);
    return { name: methods[j], type: piTelescope(tel, applyArgs(v(motive), [...s.resultIndices, target])) };
  });

  return {
    former: { type: piTelescope(params, piTelescope(indices, result)), params: [], levels: [...levels] },
    ctors: ctors.map((c, i) => ({
      name: c.name,
      // Written in the scope of the params, and stored with them Π-prefixed, so a nullary
      // `@List.nil()` still takes `A` by arrow.
      def: { type: piTelescope(params, c.type), params: [], levels: [...levels], ctorOf: { inductive: name, index: i } },
    })),
    recursor: {
      type: applyArgs(v(motive), [...indexVars, v(major)]),
      params: [
        ...params,
        { name: motive, type: motiveType },
        ...methodParams,
        ...indices,
        { name: major, type: applied(indexVars) },
      ],
      levels: motiveLevel === undefined ? [...levels] : [...levels, motiveLevel],
      recursorOf: { paramNames, indexCount, levelNames: [...levels], ctors: specs },
    },
    indices,
    sort,
  };
}

/**
 * ι-reduction: `@I(params, m, methods…, indices…, @I.cj<ℓ…>() params fields…)` becomes the
 * j-th method applied to each field, with the inductive hypothesis after each recursive one.
 *
 * The hypothesis for a direct recursive field `f` is the recursor again, at the same levels,
 * with the same params, motive and methods, and with `f`'s own indices — which were written in
 * terms of the params and the earlier fields, so the actual ones are put in for those, all at
 * once. For a branching recursive field `f : &x₁:A₁ … &xₖ:Aₖ $I(P, e)`, the hypothesis is
 * `\x₁:A₁' … \xₖ:Aₖ' @I(…, e', f x₁ … xₖ)` with capture-avoiding binder names.
 *
 * `weakMajor` lets the major premise be weakened first, which is what conversion wants: a
 * major premise that only becomes a constructor after unfolding still reduces.
 */
export function iota(t: Extract<Term, { t: 'const' }>, delta: Delta, weakMajor = false): Term | undefined {
  const def = delta[t.name];
  const info = def?.recursorOf;
  if (!info || def.faulty) return undefined;
  if (t.levels.length !== def.levels.length || t.args.length !== def.params.length) return undefined;

  const p = info.paramNames.length;
  const methodsEnd = p + 1 + info.ctors.length;
  const last = t.args[t.args.length - 1];
  const { head, args } = peelApps(weakMajor ? weak(last, delta) : last);
  if (head.t !== 'const' || head.args.length !== 0) return undefined;
  if (head.levels.length !== info.levelNames.length) return undefined;
  if (!head.levels.every((l, i) => levelEq(l, t.levels[i]))) return undefined;

  const j = info.ctors.findIndex((c) => c.name === head.name);
  if (j < 0) return undefined;
  const ctor = info.ctors[j];
  if (args.length !== p + ctor.fields.length) return undefined;

  const fieldArgs = args.slice(p);
  const into = new Map<string, Term>([
    ...info.paramNames.map((n, i): [string, Term] => [n, t.args[i]]),
    ...ctor.fields.map((f, i): [string, Term] => [f.name, fieldArgs[i]]),
  ]);
  const levelMap = new Map<string, Level>(
    info.levelNames.map((n, i): [string, Level] => [n, t.levels[i]]),
  );
  const prefix = t.args.slice(0, methodsEnd);
  const avoid = new Set<string>();
  for (const a of prefix) freeVars(a, avoid);
  for (const a of fieldArgs) freeVars(a, avoid);

  let out: Term = t.args[p + 1 + j];
  ctor.fields.forEach((f, i) => {
    out = app(out, fieldArgs[i]);
    if (f.recursive) {
      const sub = new Map(into);
      const used = new Set(avoid);
      const bound: Param[] = [];
      for (const rp of f.recParams) {
        const rpType = substMany(substLevels(rp.type, levelMap), sub);
        const name = unused(rp.name, used);
        used.add(name);
        sub.set(rp.name, v(name));
        bound.push({ name, type: rpType });
      }
      const indices = f.recIndices.map((r) => substMany(substLevels(r, levelMap), sub));
      const appliedField = applyArgs(fieldArgs[i], bound.map((b) => v(b.name)));
      const recCall = con(t.name, [...prefix, ...indices, appliedField], t.levels);
      out = app(out, lamTelescope(bound, recCall));
    }
  });
  return out;
}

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
      return bound.includes(t.name) ? undefined : unfold(t.name, [], delta, []);
    case 'app': {
      if (t.fn.t === 'lam') return subst(t.fn.body, t.fn.param, t.arg);
      const fn = weakOnce(t.fn, delta, bound);
      return fn && app(fn, t.arg);
    }
    case 'const':
      return unfold(t.name, t.args, delta, t.levels) ?? iota(t, delta, true);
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
      return bound.includes(t.name) ? undefined : unfold(t.name, [], delta, []);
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
      const done = unfold(t.name, t.args, delta, t.levels) ?? iota(t, delta);
      if (done) return done;
      for (let i = 0; i < t.args.length; i++) {
        const arg = reduceOnce(t.args[i], delta, bound);
        if (arg) return con(t.name, t.args.map((a, j) => (j === i ? arg : a)), t.levels);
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
  : t.t === 'const' ? con(t.name, t.args.map((a, j) => (j === i ? c : a)), t.levels)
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
  if (a.t === 'sort' && b.t === 'sort') return levelEq(a.level, b.level) ? [] : undefined;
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
    if (
      a.name !== b.name ||
      a.args.length !== b.args.length ||
      a.levels.length !== b.levels.length ||
      !a.levels.every((x, i) => levelEq(x, b.levels[i]))
    ) {
      return undefined;
    }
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

/**
 * Cumulativity: `A ≤ B` after weakening.
 *
 * Sorts follow Sort-level ≤ (Prop ≤ Type<0> ≤ Type<1> ≤ … on concrete numerals). Pi-types
 * compare with an invariant domain (definitional equality) and a covariant codomain.
 * Convertible types also count as ≤.
 */
export function leq(
  a: Term,
  b: Term,
  delta: Delta = {},
  l: Bound = undefined,
  r: Bound = undefined,
): boolean {
  if (conv(a, b, delta, l, r)) return true;
  const left = weak(a, delta);
  const right = weak(b, delta);
  if (left.t === 'sort' && right.t === 'sort') return levelLeq(left.level, right.level);
  if (left.t === 'pi' && right.t === 'pi') {
    return (
      conv(left.from, right.from, delta, l, r) &&
      leq(left.to, right.to, delta, { name: left.param, up: l }, { name: right.param, up: r })
    );
  }
  return false;
}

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
    terms: Iterable<string> = [],
  ) {
    for (const [name, kind] of kinds) this.kinds.set(name, kind);
    for (const name of terms) if (!this.kinds.has(name)) this.shadowed.add(name);
  }

  /**
   * Whether an annotation has to be one: with no context nothing can be told apart, so
   * nothing is checked and nothing is greedy either.
   */
  private get strict(): boolean {
    return this.annot && this.ctx !== undefined;
  }

  /**
   * The definition a bare name means, if any. A recursor is never one: its bare spelling is
   * its family's, `Nat` being the type and `@Nat(...)` the eliminator.
   */
  private bare(name: string): Definition | undefined {
    const def = this.ctx?.get(name);
    return def?.recursorOf ? undefined : def;
  }

  /** The type former `$name`, if an inductive in scope declared one. */
  private former(name: string): Definition | undefined {
    return this.ctx?.get(`$${name}`);
  }

  /**
   * Whether a bare `name` here is the type former `$name`: nothing nearer is called that,
   * and an inductive is.
   */
  private bareFormer(name: string): Definition | undefined {
    if (this.shadowed.has(name) || this.kinds.has(name) || this.bare(name)) return undefined;
    return this.former(name);
  }

  /**
   * The kind a name stands at, if it stands for a type at all. `sigil` says how it was
   * written: bare, as `$name`, or as `@name`, which is never a former's spelling.
   */
  private kindOf(name: string, sigil: 'bare' | 'ind' | 'const' = 'bare'): Type | undefined {
    if (sigil === 'ind') return this.former(name)?.type;
    const def = sigil === 'const' ? this.ctx?.get(name) : undefined;
    if (sigil === 'const') {
      return def && def.params.length === 0 && def.levels.length === 0 && isKind(def.type) ? def.type : undefined;
    }
    if (this.shadowed.has(name)) return undefined;
    const here = this.kinds.get(name);
    if (here) return here;
    const named = this.bare(name);
    if (!named) return this.former(name)?.type;
    return named.params.length === 0 && named.levels.length === 0 && isKind(named.type)
      ? named.type
      : undefined;
  }

  /** A name is a type when a binder here opened it, or a definition declares one. */
  private isType(name: string, sigil: 'bare' | 'ind' | 'const' = 'bare'): boolean {
    return this.ctx !== undefined && this.kindOf(name, sigil) !== undefined;
  }

  /**
   * Where the tuple of the `$name` at `i` opens, if it has one: a `(` touching the name, or
   * touching the `>` that closes its levels. One with a space before it is an ordinary
   * bracketed argument, which is what keeps `$Vec<u> (f A) n` meaning juxtaposition.
   */
  private tupleAt(i: number): number | undefined {
    let last = this.toks[i];
    let j = i + 1;
    if (this.toks[j]?.kind === 'lt') {
      let depth = 0;
      for (; j < this.toks.length; j++) {
        const kind = this.toks[j].kind;
        if (kind === 'lt') depth++;
        else if (kind === 'gt' && --depth === 0) break;
      }
      if (j >= this.toks.length) return undefined;
      last = this.toks[j];
      j++;
    }
    const open = this.toks[j];
    return open?.kind === 'open' && open.start === last.end ? j : undefined;
  }

  /**
   * A name standing for a term here: a binder whose annotation was not a kind, so it was
   * shadowed as a type, or a definition that is not itself a type.
   */
  private isTermName(name: string): boolean {
    if (this.ctx === undefined) return false;
    if (this.shadowed.has(name)) return true;
    const def = this.bare(name);
    if (!def) return false;
    return !(def.params.length === 0 && def.levels.length === 0 && isKind(def.type));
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
    if (t?.kind === 'sort') return 0;
    // A tuple saturates a former by itself, so nothing after it is one of its arguments.
    if (t?.kind === 'ind') {
      const kind = this.kindOf(t.value, 'ind');
      return kind && this.tupleAt(i) === undefined ? arityOf(kind) : 0;
    }
    if (t?.kind === 'iden' || t?.kind === 'const') {
      const kind = this.kindOf(t.value, t.kind === 'const' ? 'const' : 'bare');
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
      case 'sort':
        return true;
      case 'lambda':
        return bracketed;
      case 'ind':
        return this.isType(t.value, 'ind');
      case 'const':
        return this.isType(t.value, 'const');
      case 'iden':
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
      case 'ind':
      case 'const':
      case 'open':
      case 'sort':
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
      if (kind === 'close' || kind === 'comma' || kind === 'arrow' || kind === 'gt') break;
      // An annotation takes the arguments its head's kind says it takes and no more.
      // Those arguments may be terms — `Vec n` and `Vec @zero()` are types indexed by
      // terms — so a spine stops at the arity, or at a token that cannot be an argument
      // (`=`, a comma, …). A binder head has unknown arity and is already a complete atom,
      // so the second check is what stops the line at the `=` of a term line.
      if (this.annot && parts.length > 0 && (parts.length > cap || !this.startsArg(this.i))) break;
      // A name gets as far as `atom`, which has more to say about one than this does.
      const word = this.toks[this.i].kind;
      if (this.strict && parts.length === 0 && word !== 'iden' && word !== 'ind' && !this.startsType(this.i)) {
        const t = this.toks[this.i];
        throw new ScrollError(
          E.BAD_TYPE,
          `"${t.value}" is not a type`,
          t.line,
          columnOf(t),
          t.end + 1,
          'A type is a declared name, an arrow, a "&" over a type or a term, Prop, Type<ℓ>, or Sort<ℓ>',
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
          ? [
              `"&${name}" with no type after it`,
              `Write what it ranges over, as in "&${name} : Type<0> ..." over a type, or "&${name} : Nat ..." over a term`,
            ]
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

  /** That a call names a constant in scope, and takes as many levels and arguments as declared. */
  private check(at: Token, got: number, levelCount: number) {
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
    // A bare type axiom is not callable. An inductive's recursor is a definition with params
    // (`@Nat(...)`), and its type former lives under `$Nat`, so neither is caught here.
    if (def.params.length === 0 && def.levels.length === 0 && isKind(def.type)) {
      throw new ScrollError(
        E.WRONG_SORT,
        `"@${at.value}" is a type, and a type is written as its name`,
        at.line,
        columnOf(at),
        at.end + 1,
        `Write it as "${at.value}", with no brackets after it`,
      );
    }
    if (def.levels.length !== levelCount) {
      const want = def.levels.length;
      throw new ScrollError(
        E.BAD_ARITY,
        `"@${at.value}" takes ${count(want, 'universe level')}, and was given ${levelCount}`,
        at.line,
        columnOf(at),
        at.end + 1,
        want === 0
          ? `Call it as "@${at.value}(...)" with no level brackets`
          : `Call it as "@${at.value}<${def.levels.join(', ')}>(...)"`,
      );
    }
    const want = def.params.length;
    if (want !== got) {
      const lv = showLevels(def.levels.map((n) => ({ l: 'param' as const, name: n })));
      throw new ScrollError(
        E.BAD_ARITY,
        `"@${at.value}" takes ${count(want, 'argument')}, and was given ${got}`,
        at.line,
        columnOf(at),
        at.end + 1,
        want === 0
          ? `Call it as "@${at.value}${lv}()"; an axiom takes nothing, and its arrows apply it instead`
          : `Call it as "@${at.value}${lv}(${def.params.map((p) => p.name).join(', ')})"`,
      );
    }
  }

  /** `<level, …>` — rejects an empty `<>`. */
  private levels(open: Token): Level[] {
    if (this.toks[this.i]?.kind === 'gt') {
      throw new ScrollError(
        E.BAD_TYPE,
        'Empty universe level brackets',
        open.line,
        columnOf(open),
        open.end + 1,
        'Write at least one level, as in "<0>" or "<u, v>", or omit the brackets when there are none',
      );
    }
    const out: Level[] = [];
    for (;;) {
      out.push(this.level());
      const next = this.toks[this.i];
      if (next?.kind === 'comma') {
        this.i++;
        continue;
      }
      if (next?.kind !== 'gt') {
        throw new ScrollError(
          E.UNCLOSED_GROUP,
          'An opening "<" with no closing ">" on the line',
          open.line,
          columnOf(open),
          open.end + 1,
        );
      }
      this.i++;
      return out;
    }
  }

  /** Optional levels after a constant name: omit only when there are none. */
  private optLevels(): Level[] {
    const open = this.toks[this.i];
    if (open?.kind !== 'lt') return [];
    this.i++;
    return this.levels(open);
  }

  /**
   * One level: an atom, then zero or more `+ number` postfixes.
   *
   * `max` / `imax` are ordinary identifiers that become level operators only here.
   */
  private level(): Level {
    let base = this.levelAtom();
    while (this.toks[this.i]?.kind === 'plus') {
      const plus = this.toks[this.i];
      this.i++;
      const n = this.toks[this.i];
      if (n?.kind !== 'number') {
        throw new ScrollError(
          E.BAD_TYPE,
          'A "+" in a universe level must be followed by a number',
          plus.line,
          columnOf(plus),
          plus.end + 1,
          'Write it as "u+1" or "0+2"',
        );
      }
      this.i++;
      base = { l: 'add', base, n: parseInt(n.value, 10) };
    }
    return base;
  }

  private levelAtom(): Level {
    const t = this.toks[this.i];
    if (!t) {
      throw new ScrollError(E.BAD_TYPE, 'A universe level was expected', 1, 1);
    }
    if (t.kind === 'number') {
      this.i++;
      return lvl(parseInt(t.value, 10));
    }
    if (t.kind === 'iden') {
      if (t.value === 'max' || t.value === 'imax') {
        this.i++;
        const open = this.toks[this.i];
        if (open?.kind !== 'lt') {
          throw new ScrollError(
            E.BAD_TYPE,
            `"${t.value}" takes exactly two levels in angle brackets`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Write it as "${t.value}<a, b>"`,
          );
        }
        this.i++;
        const args = this.levels(open);
        if (args.length !== 2) {
          throw new ScrollError(
            E.BAD_TYPE,
            `"${t.value}" takes exactly two levels, and was given ${args.length}`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Write it as "${t.value}<a, b>"`,
          );
        }
        return { l: t.value, a: args[0], b: args[1] };
      }
      this.i++;
      return { l: 'param', name: t.value };
    }
    throw new ScrollError(
      E.BAD_TYPE,
      `"${t.raw}" is not a universe level`,
      t.line,
      columnOf(t),
      t.end + 1,
      'A level is a number, a name, "max<a, b>", "imax<a, b>", or one of those plus a number',
    );
  }

  /**
   * After a `Type` / `Sort` keyword: require `<level>` with exactly one level.
   * `Prop` takes none.
   */
  private sortTerm(kw: Token): Term {
    if (kw.value === 'Prop') {
      if (this.toks[this.i]?.kind === 'lt') {
        throw new ScrollError(
          E.BAD_TYPE,
          'Prop takes no universe level',
          kw.line,
          columnOf(kw),
          kw.end + 1,
          'Write Prop on its own; Type<ℓ> and Sort<ℓ> are the leveled sorts',
        );
      }
      return PROP;
    }
    const open = this.toks[this.i];
    if (open?.kind !== 'lt') {
      throw new ScrollError(
        E.BAD_TYPE,
        `"${kw.value}" needs a universe level in angle brackets`,
        kw.line,
        columnOf(kw),
        kw.end + 1,
        `Write it as "${kw.value}<0>" or "${kw.value}<u>"`,
      );
    }
    this.i++;
    const args = this.levels(open);
    if (args.length !== 1) {
      throw new ScrollError(
        E.BAD_TYPE,
        `"${kw.value}" takes exactly one level, and was given ${args.length}`,
        kw.line,
        columnOf(kw),
        kw.end + 1,
        `Write it as "${kw.value}<ℓ>"`,
      );
    }
    // Type<ℓ> is Sort-level ℓ+1; Sort<ℓ> is Sort-level ℓ.
    if (kw.value === 'Type') {
      return sortAt(normalizeLevel({ l: 'add', base: args[0], n: 1 }));
    }
    return sortAt(args[0]);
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
      case 'sort': {
        this.i++;
        return this.sortTerm(t);
      }
      case 'iden': {
        this.i++;
        // Reserved sort spellings are tokens of kind `sort`, so an ordinary iden is never one.
        // In an annotation a name is ordinarily a type; a term variable is allowed too,
        // because a kind may be indexed by a term: in `Vec n` the `n` is the one a binder opened.
        if (this.strict && !this.isType(t.value) && !this.isTermName(t.value)) {
          throw new ScrollError(
            E.UNKNOWN_TYPE,
            `"${t.value}" is not a type anything in scope declares`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Declare it above with "$${t.value} : Type<0>" or "@${t.value} : Type<0>", or spell the name as it was declared`,
          );
        }
        // A bare name nothing nearer claims is an inductive's former, written without its `$`:
        // `Nat`, `List Nat`. That spelling has nowhere to put levels, so a family with level
        // params has to be written with the sigil.
        const former = this.bareFormer(t.value);
        if (former) {
          if (former.levels.length > 0) {
            throw new ScrollError(
              E.BAD_ARITY,
              `"$${t.value}" takes ${count(former.levels.length, 'universe level')}, which a bare "${t.value}" has nowhere to write`,
              t.line,
              columnOf(t),
              t.end + 1,
              `Write it as "$${t.value}<${former.levels.join(', ')}>"`,
            );
          }
          return con(`$${t.value}`, [], []);
        }
        return v(t.value);
      }
      case 'ind': {
        this.i++;
        const def = this.former(t.value);
        if (this.ctx && !def) {
          throw new ScrollError(
            E.UNKNOWN_TYPE,
            `"$${t.value}" is not an inductive anything in scope declares`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Declare it above with "$${t.value} : Type<0>" and its constructors, or spell the name as it was declared`,
          );
        }
        const tuple = this.tupleAt(this.i - 1);
        const levels = this.optLevels();
        if (def && def.levels.length !== levels.length) {
          const want = def.levels.length;
          throw new ScrollError(
            E.BAD_ARITY,
            `"$${t.value}" takes ${count(want, 'universe level')}, and was given ${levels.length}`,
            t.line,
            columnOf(t),
            t.end + 1,
            want === 0 ? `Write it as "$${t.value}" with no level brackets` : `Write it as "$${t.value}<${def.levels.join(', ')}>"`,
          );
        }
        const head = con(`$${t.value}`, [], levels);
        if (tuple === undefined) return head;
        // The tuple is the params and then the indices, applied in turn, and all of them.
        const open = this.toks[tuple];
        this.i = tuple + 1;
        const args = this.args(open);
        const want = def ? arityOf(def.type) : args.length;
        if (args.length !== want) {
          throw new ScrollError(
            E.BAD_ARITY,
            `"$${t.value}" takes ${count(want, 'argument')} (its parameters, then its indices), and was given ${args.length}`,
            t.line,
            columnOf(t),
            t.end + 1,
            want === 0
              ? `Write it as "$${t.value}${showLevels(levels)}", with no brackets, or "()"`
              : 'Write every parameter and index in the brackets, or apply it by juxtaposition with no brackets touching the name',
          );
        }
        return applyArgs(head, args);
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
        this.i++;
        const levels = this.optLevels();
        const open = this.toks[this.i];
        // With no levels the `(` must touch the name; with levels it follows `>`.
        const tight =
          levels.length === 0 ? open && open.kind === 'open' && open.start === t.end : open?.kind === 'open';
        if (!tight || !open) {
          throw new ScrollError(
            E.CALL_NEEDS_ARGS,
            `"@${t.value}" is a constant, so it has to be called`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Write its arguments straight after the name, as in "@${t.value}(x)", or "@${t.value}()" if it takes none`,
          );
        }
        this.i++;
        const args = this.args(open);
        this.check(t, args.length, levels.length);
        return con(t.value, args, levels);
      }
      default:
        throw new ScrollError(
          E.NOT_A_TERM,
          `"${t.raw}" is not something a term can contain`,
          t.line,
          columnOf(t),
          t.end + 1,
          'A term is made of names, brackets, application, "\\" and "&" binders, Prop, Type<ℓ>, Sort<ℓ> and calls',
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
 * opened at, which is what lets a word in the line be read as one. `terms` are the names the
 * line's params opened as terms, which a definition of the same name does not reach past.
 */
export const parseTerm = (
  toks: Token[],
  at?: Token,
  ctx?: Context,
  kinds?: Kinds,
  terms?: Iterable<string>,
): Term => new TermParser(toks, at, ctx, kinds, terms).parse();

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
  terms?: Iterable<string>,
): { type: Type; next: number } => new TermParser(toks, at, ctx, kinds, terms).type(i);
