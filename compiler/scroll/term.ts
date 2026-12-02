/**
 * An Extended Calculus of Constructions with Lean-style explicit universe levels.
 *
 *   level  : number | level "+" number | "max" "<" levels ">" | "imax" "<" levels ">" | iden
 *   levels : level ("," level)*
 *   sort   : "Prop" | "Type" "_" level | "Sort" "_" level           // exactly 1 level
 *   union  : "<" term ("," term)* ">"
 *   binder : term | "(" iden ":" term ")"
 *   member : "." (iden | number)
 *   term   : iden | sort | "(" term ")" | binder "->" term | binder "=>" term
 *          | term member? ("_" levels)? union? | term term
 *
 * A constant, a type former, a constructor, a member and the recursor are all *called* the
 * same way: `name_levels<union>`, with the levels after an underscore and the union holding
 * its params. A constructor's fields, a lambda's argument and what a member is given past its
 * receiver are applied by writing them beside it, `succ x`, `f x`, `x.add y`. An inductive `I`
 * puts four kinds of constant in Δ: the type former under `$I` (an axiom of type `&params.
 * &indices. Sort`), the recursor under `I.rec`, each constructor under `I.c`, and each member
 * under `I.m`. A former is a `const` node like any other; `I_ℓ<a, b>` is that node applied.
 *
 * Sorts are stored as a **Sort-level** `Level` (Lean-style): Prop = 0, Type_ℓ = ℓ+1.
 * Definitional: `Sort_0 ≡ Prop`, `Sort_n+1 ≡ Type_n`. Universes are cumulative on
 * concrete numerals; with level parameters comparison is conservative.
 *
 * Pi-types live at `Sort(imax u v)` where u,v are the Sort-levels of domain and codomain —
 * impredicative into Prop (`imax(_, 0) = 0`) and predicative elsewhere.
 *
 * Reduction is beta and delta together, at every level. This module stays plain data and
 * plain functions — a `Term` and a `Delta` are both JSON.
 */
import { check } from './check';
import { E, ScrollError } from './errors';
import { columnOf, isReserved, REC, type Token } from './tokens';

/**
 * A universe level expression.
 *
 * Internally, a sort is always a Sort-level: Prop is `0`, `Type_ℓ` is `ℓ+1`.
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
/** `Type_i` — stored as Sort-level `i+1`. */
export const typeUniv = (i: number): Term => sortAt(lvl(i + 1));
/** The smallest Type universe — written `Type_0`. */
export const TYPE0: Term = typeUniv(0);

export const isSort = (t: Term): boolean => t.t === 'sort';

const maxOperands = (l: Level): Level[] => (l.l === 'max' ? [...maxOperands(l.a), ...maxOperands(l.b)] : [l]);

/**
 * Put a level in a canonical shape, so that equal levels are written the same way.
 *
 *   - numerals are folded, and `+n` goes into a `max`, since `max(a, b) + n = max(a+n, b+n)`
 *   - a `max` is flattened, an operand below another is dropped, and what is left is in a fixed
 *     order, so `max(v, u)` and `max(u, max(v, u))` are both `max(u, v)`
 *   - `imax(a, b)` is `max(a, b)` once `b` is provably not 0, is `0` when `b` is, is `b` when
 *     `a` is `0`, and is `a` when both are the same. Otherwise it stays, as `imax` really is
 *     not a `max`.
 */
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
      if (base.l === 'max') {
        return normalizeLevel(
          maxOperands(base)
            .map((o): Level => ({ l: 'add', base: o, n: level.n }))
            .reduceRight((acc, o): Level => ({ l: 'max', a: o, b: acc })),
        );
      }
      return { l: 'add', base, n: level.n };
    }
    case 'max': {
      const ops = [...maxOperands(normalizeLevel(level.a)), ...maxOperands(normalizeLevel(level.b))];
      const keep = ops.filter(
        (o, i) => !ops.some((p, j) => j !== i && levelLeq(o, p) && (!levelLeq(p, o) || j < i)),
      );
      keep.sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
      return keep.reduceRight((acc, o): Level => ({ l: 'max', a: o, b: acc }));
    }
    case 'imax': {
      const a = normalizeLevel(level.a);
      const b = normalizeLevel(level.b);
      if (b.l === 'num' && b.n === 0) return lvl(0);
      if (a.l === 'num' && a.n === 0) return b;
      if (levelNeverZero(b)) return normalizeLevel({ l: 'max', a, b });
      if (levelEq(a, b)) return a;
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

/** The level parameters a level mentions, in order of first appearance. */
function levelParams(level: Level, out: string[] = []): string[] {
  switch (level.l) {
    case 'param':
      if (!out.includes(level.name)) out.push(level.name);
      break;
    case 'add':
      levelParams(level.base, out);
      break;
    case 'max':
    case 'imax':
      levelParams(level.a, out);
      levelParams(level.b, out);
      break;
  }
  return out;
}

/** The level parameters a term mentions, in order of first appearance. */
export function termLevelNames(t: Term, out: string[] = []): string[] {
  switch (t.t) {
    case 'var':
      break;
    case 'sort':
      levelParams(t.level, out);
      break;
    case 'app':
      termLevelNames(t.fn, out);
      termLevelNames(t.arg, out);
      break;
    case 'const':
      t.levels.forEach((l) => levelParams(l, out));
      t.args.forEach((a) => termLevelNames(a, out));
      break;
    case 'lam':
      termLevelNames(t.type, out);
      termLevelNames(t.body, out);
      break;
    case 'pi':
      termLevelNames(t.from, out);
      termLevelNames(t.to, out);
      break;
  }
  return out;
}

/** `level` taken down by `k`, as far as it goes: what `u` is when `u+k` is known to be `level`. */
function lowerLevel(level: Level, k: number): Level {
  if (k === 0) return level;
  const n = normalizeLevel(level);
  switch (n.l) {
    case 'num':
      return lvl(Math.max(0, n.n - k));
    case 'add':
      return n.n > k ? { l: 'add', base: n.base, n: n.n - k } : n.base;
    case 'max':
      return { l: 'max', a: lowerLevel(n.a, k), b: lowerLevel(n.b, k) };
    default:
      return n;
  }
}

/** `u` or `u+k` for a level parameter `u` the pattern is about: its name and its offset. */
function levelSlot(level: Level, names: (n: string) => boolean): { name: string; k: number } | undefined {
  const n = normalizeLevel(level);
  if (n.l === 'param' && names(n.name)) return { name: n.name, k: 0 };
  if (n.l === 'add' && n.base.l === 'param' && names(n.base.name)) return { name: n.base.name, k: n.n };
  return undefined;
}

/**
 * What a definition's own level parameters can be read off from: a param's type has them
 * where they stand alone (`Type_u`, `Type_u+1`, `Vec_u<…>`), and reading them off is what
 * gives them a value at a call. A level only inside a `max` or an `imax` has none: a `max`
 * can be met by more than one pair.
 */
export function inferableLevels(t: Term, out = new Set<string>()): Set<string> {
  const any = () => true;
  const take = (level: Level) => {
    const slot = levelSlot(level, any);
    if (slot) out.add(slot.name);
  };
  switch (t.t) {
    case 'var':
      break;
    case 'sort':
      take(t.level);
      break;
    case 'app':
      inferableLevels(t.fn, out);
      inferableLevels(t.arg, out);
      break;
    case 'const':
      t.levels.forEach(take);
      t.args.forEach((a) => inferableLevels(a, out));
      break;
    case 'lam':
      inferableLevels(t.type, out);
      inferableLevels(t.body, out);
      break;
    case 'pi':
      inferableLevels(t.from, out);
      inferableLevels(t.to, out);
      break;
  }
  return out;
}

/**
 * Read the unknown levels off what an argument turned out to be: `pattern` is a param's type
 * with the levels still to be found in it, `actual` is the type the argument has. A sort gives
 * a floor, since `Type_u` takes any smaller sort too, and a constant gives the level it was
 * written at. What is found for a level is added to `found`, which keeps every candidate.
 */
function matchLevels(
  pattern: Term,
  actual: Term,
  unknown: (n: string) => boolean,
  found: Map<string, Level[]>,
  delta: Delta,
  retry = true,
): void {
  const add = (level: Level, against: Level) => {
    const slot = levelSlot(level, unknown);
    if (!slot) return;
    const list = found.get(slot.name) ?? [];
    list.push(lowerLevel(against, slot.k));
    found.set(slot.name, list);
  };
  if (pattern.t === 'sort' && actual.t === 'sort') return add(pattern.level, actual.level);
  if (pattern.t === 'const' && actual.t === 'const' && pattern.name === actual.name) {
    pattern.levels.forEach((l, i) => actual.levels[i] && add(l, actual.levels[i]));
    pattern.args.forEach((a, i) => actual.args[i] && matchLevels(a, actual.args[i], unknown, found, delta));
    return;
  }
  if (pattern.t === 'pi' && actual.t === 'pi') {
    matchLevels(pattern.from, actual.from, unknown, found, delta);
    matchLevels(pattern.to, actual.to, unknown, found, delta);
    return;
  }
  if (pattern.t === 'app' && actual.t === 'app') {
    matchLevels(pattern.fn, actual.fn, unknown, found, delta);
    matchLevels(pattern.arg, actual.arg, unknown, found, delta);
    return;
  }
  // The shapes differ, which may only be a definition not yet unfolded.
  if (retry) {
    const next = weak(actual, delta);
    if (next !== actual && JSON.stringify(next) !== JSON.stringify(actual)) {
      matchLevels(pattern, next, unknown, found, delta, false);
    }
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
      return `max<${showLevel(n.a)},${showLevel(n.b)}>`;
    case 'imax':
      return `imax<${showLevel(n.a)},${showLevel(n.b)}>`;
  }
}

/** Levels after an underscore, as they are written: `_u,v`, or nothing when there are none. */
export const showLevels = (levels: Level[]): string =>
  levels.length === 0 ? '' : `_${levels.map(showLevel).join(',')}`;

/**
 * Prefer `Prop` / `Type_ℓ` spellings; fall back to `Sort_ℓ`.
 *
 * Sort-level 0 is Prop; a successor Sort-level is Type of the predecessor.
 */
export function showSort(level: Level): string {
  const n = normalizeLevel(level);
  if (n.l === 'num' && n.n === 0) return 'Prop';
  const pred = predecessor(n);
  return pred ? `Type_${showLevel(pred)}` : `Sort_${showLevel(n)}`;
}

/** The level one below, when there certainly is one: every way it can be read is at least 1. */
export function predecessor(level: Level): Level | undefined {
  switch (level.l) {
    case 'num':
      return level.n >= 1 ? lvl(level.n - 1) : undefined;
    case 'add':
      return level.n === 1 ? level.base : { l: 'add', base: level.base, n: level.n - 1 };
    case 'max': {
      const a = predecessor(level.a);
      const b = predecessor(level.b);
      return a && b ? { l: 'max', a, b } : undefined;
    }
    default:
      return undefined;
  }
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
export const DEAD = '_';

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
    /** Whether the field is a proof: its type is a proposition. */
    proof: boolean;
  }[];
  /** The index arguments of the constructor's result type. */
  resultIndices: Term[];
}

/**
 * What a constant stands for: the type declared for it, the params its term line took, and
 * that term — unless it has no term line, in which case it is an **axiom**, a constant of a
 * declared type that nothing says the value of, so it never unfolds.
 *
 * There is one kind of definition at every level. `@Nat : Type_0` is an axiom whose type is
 * a universe, which is what declaring a base type is; `@List : Type_0 -> Type_0` with a term
 * line is a type operator, and reads exactly as a term definition does. Universe polymorphism
 * is written with explicit level parameters: `id_u<X: Sort_u>: X -> X`.
 *
 * An inductive `$Vec` is three kinds of entry, none of them special to the rules: the type
 * former is an axiom under `$Vec` (so `Vec_u<A, n>` is the former called at its levels), the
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
  /**
   * The ones among `levels` that a call does not write, because the types of its params say
   * them: `Prod<a: Type_u, b: Type_v>` takes `u` and `v` from whatever `a` and `b` are. What is
   * left, the levels the params do not mention, a call has to give after an underscore.
   */
  inferred?: string[];
  body?: Term;
  faulty?: true;
  /**
   * A variable that stands in scope as a definition: an inductive's own param while its body
   * is read. It means the variable, never a constant, whatever its type is.
   */
  local?: true;
  /**
   * Set on a short name that stands for a longer one inside an inductive's (or a constant's)
   * body: `@succ` there means `@Nat.succ`. A call resolves it at parse time, so no term ever
   * holds the short name.
   */
  alias?: string;
  /**
   * Set on what the prelude defines (`Unit`, `Void`, `Prod`). It is in every scope, and a short
   * constructor name is never taken from it, so a family's own `pair` or `unit` is not ambiguous.
   */
  builtin?: true;
  /**
   * ι data on a recursor. Its params are, in order: the family's parameters, the indices, the
   * major premise, the motive, and one method per constructor.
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
  /**
   * A member of an inductive family declared in its body. Its params are the family's, as
   * the first `prefix` of them, and then its own, whose first is the receiver `x` of `x.name`.
   */
  memberOf?: { owner: string; prefix: number };
  /** Marks a constructor constant for documentation / tooling. */
  ctorOf?: { inductive: string; index: number };
  /**
   * A structure-like inductive: one constructor, no indices, no recursive fields. Set on the
   * type former. `projs` are the field projections (`Prod.fst`, …), in constructor-field order;
   * empty when the structure is unit-like. Conversion uses this for structure η and unit η.
   */
  structureOf?: { ctor: string; projs: string[] };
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
  /** Every name in scope, where the scope can say: it is how a constructor is found by its short name. */
  keys?(): Iterable<string>;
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
    // Structure η needs the projections even when the term never wrote them.
    if (def.structureOf) for (const p of def.structureOf.projs) reach(p);
    if (def.ctorOf) {
      const former = `$${def.ctorOf.inductive}`;
      if (!(former in into)) reach(former);
      else if (into[former].structureOf) for (const p of into[former].structureOf!.projs) reach(p);
    }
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
 * A name like the one given that nothing in `taken` uses. `x` becomes `x1`, and an `x1`
 * already in the way becomes `x2` rather than `x11`, which is why the renderer sets trailing
 * digits as a subscript: a freshened name reads as the variable it came from. It has no
 * underscore, since a name cannot have one, so what is printed is a name that reads back.
 */
function fresh(name: string, taken: Set<string>): string {
  const base = name.replace(/\d+$/, '');
  for (let i = 1; ; i++) {
    const candidate = `${base}${i}`;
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

/** A constant's name as it is written: a type former has no sigil, so `$Nat` is `Nat`. */
export const nameOf = (name: string): string => (isFormer(name) ? name.slice(1) : name);

/**
 * A name called: `name_levels<args>`, which is the one way a constant, an axiom or a type
 * former is written with its universe levels and its arguments. With neither it is the bare name.
 */
export const showCall = (name: string, levels: Level[], args: string[]): string =>
  `${name}${showLevels(levels)}${args.length === 0 ? '' : `<${args.join(', ')}>`}`;

/** A constant's name and its levels: `Vec_u`. */
export const showHead = (t: Extract<Term, { t: 'const' }>): string =>
  `${nameOf(t.name)}${showLevels(t.levels)}`;

/** The path to the `k`-th of `n` arguments of an application spine rooted at `path`. */
export const spineArgPath = (path: Path, k: number, n: number): Path => [
  ...path,
  ...Array<number>(n - 1 - k).fill(0),
  1,
];

/**
 * Where the receiver of a member's constant sits among its args, and how many of the leading
 * ones the receiver's type supplies, so a call can be written back as `x.name<…>`. A member
 * records it when it is declared, and so does a recursor; printing is the only reader.
 */
export interface CallShape {
  recv: number;
  hide: number;
  famLevels: number;
}
const SHAPES = new Map<string, CallShape>();
export const setCallShape = (name: string, shape: CallShape) => void SHAPES.set(name, shape);
/**
 * The constructors, by full name, with how many params their family has: those are what goes
 * in the `<…>` of a constructor, and what is left is its fields, applied. A page shows one by
 * its short name, since what follows it says what it builds; error messages keep the full one.
 */
const CTORS = new Map<string, number>();
/**
 * Which of a constant's levels a call does not write, by name in Δ: what a page shows after
 * the `_` is only the ones that were written, since the rest are what reading it back works out.
 * Anything not in here shows every level it has, which is what a term built by hand does.
 */
const LEVEL_FLAGS = new Map<string, boolean[]>();
export function registerLevels(key: string, def: Pick<Definition, 'levels' | 'inferred'>): void {
  const inferred = def.inferred ?? [];
  if (inferred.length === 0) LEVEL_FLAGS.delete(key);
  else LEVEL_FLAGS.set(key, def.levels.map((n) => inferred.includes(n)));
}
/** The levels of a call that are written, from the `from`-th on. */
const written = (key: string, levels: Level[], from = 0): Level[] => {
  const flags = LEVEL_FLAGS.get(key);
  return levels.slice(from).filter((_, i) => !flags?.[from + i]);
};

/**
 * A term as it is called, whatever it is called: a constant, a type former, a constructor, a
 * member or the recursor. Every one is written `[x.]name_levels<union> field field …`:
 *
 *   levels   what follows the `_`
 *   union    what is in `<…>`: a constant's params, a former's params and indices, a
 *            constructor's family params, a member's own params, the recursor's motive and methods
 *   rest     what is applied by writing it beside, which is a constructor's fields and what a
 *            member or a constant is given past its params
 *   recv     the `x` of `x.name`, for a member and for the recursor
 */
export interface Call {
  /** What is called: a type former, a constructor, a member or recursor, or a constant. */
  kind: 'former' | 'ctor' | 'member' | 'const';
  /** The constant's name in Δ, as `Prod.fst` or `$Prod`. */
  key: string;
  /** The name as it is written. */
  name: string;
  levels: Level[];
  recv?: { term: Term; path: Path };
  union: { term: Term; path: Path }[];
  rest: { term: Term; path: Path }[];
}

/** Read a spine as a call, if its head is a constant. `short` drops a constructor's family name. */
export function callOf(t: Term, path: Path = [], short = false): Call | undefined {
  const { head, args } = peelApps(t);
  if (head.t !== 'const') return undefined;
  const n = args.length;
  const base = [...path, ...Array<number>(n).fill(0)];
  const spine = args.map((term, k) => ({ term, path: spineArgPath(path, k, n) }));
  const own = (i: number) => ({ term: head.args[i], path: [...base, i] });
  const last = (name: string) => name.slice(name.lastIndexOf('.') + 1);
  const shape = SHAPES.get(head.name);
  if (shape && head.args.length > shape.recv) {
    const all = head.args.map((_, i) => i);
    const rec = head.name.endsWith('.rec');
    return {
      kind: 'member',
      key: head.name,
      name: last(head.name),
      levels: written(head.name, head.levels, shape.famLevels),
      recv: own(shape.recv),
      union: (rec ? all.slice(shape.recv + 1) : all.slice(shape.hide, shape.recv)).map(own),
      rest: spine,
    };
  }
  if (isFormer(head.name)) {
    return { kind: 'former', key: head.name, name: nameOf(head.name), levels: written(head.name, head.levels), union: spine, rest: [] };
  }
  const params = CTORS.get(head.name);
  if (params !== undefined && head.args.length === 0) {
    return {
      kind: 'ctor',
      key: head.name,
      name: short ? last(head.name) : head.name,
      levels: written(head.name, head.levels),
      union: spine.slice(0, params),
      rest: spine.slice(params),
    };
  }
  return {
    kind: 'const',
    key: head.name,
    name: nameOf(head.name),
    levels: written(head.name, head.levels),
    union: head.args.map((_, i) => own(i)),
    rest: spine,
  };
}

/**
 * The three things a term is written with sugar for: `A*B` for `Prod<A, B>`, `(a, b, c)` for the
 * pairs nested to the right, and `()` for `Unit.unit`. A printer asks of every call whether it is
 * one of them, and writes its parts as they were typed.
 *
 *   prod   the two types
 *   tuple  the parts of a pair, which is every pair along its right side
 *   unit   the level, which is `0` unless it says otherwise
 */
export type Sugar =
  | { k: 'prod'; a: Call['rest'][number]; b: Call['rest'][number] }
  | { k: 'sum'; a: Call['rest'][number]; b: Call['rest'][number] }
  | { k: 'sigma'; name: string; from: Call['rest'][number]; to: Call['rest'][number] }
  | { k: 'dpair'; name: string; from: Call['union'][number] | Call['rest'][number]; second: Call['rest'][number] }
  | { k: 'tuple'; parts: Call['rest'] }
  | { k: 'unit'; level: Level | undefined };

/** `c` as sugar, when it is a product, a pair or the unit that is fully written. */
export function sugarOf(c: Call): Sugar | undefined {
  if (c.kind === 'former' && c.key === '$Prod' && c.union.length === 2) {
    return { k: 'prod', a: c.union[0], b: c.union[1] };
  }
  if (c.kind === 'former' && c.key === '$Sum' && c.union.length === 2) {
    return { k: 'sum', a: c.union[0], b: c.union[1] };
  }
  if (c.kind === 'former' && c.key === '$Sigma' && c.union.length === 2) {
    const fam = c.union[1].term;
    if (fam.t === 'lam') return { k: 'sigma', name: fam.param, from: c.union[0], to: { term: fam.body, path: [...c.union[1].path, 0] } };
  }
  if (c.kind === 'ctor' && c.key === 'Sigma.sigma' && c.union.length === 2 && c.rest.length === 2) {
    const fam = c.union[1].term;
    if (fam.t === 'lam' && c.rest[0].term.t === 'var' && c.rest[0].term.name === fam.param) {
      return { k: 'dpair', name: fam.param, from: c.union[0], second: c.rest[1] };
    }
  }
  if (c.kind === 'ctor' && c.key === 'Prod.pair' && c.union.length === 2 && c.rest.length === 2) {
    const parts = [c.rest[0]];
    let next = c.rest[1];
    for (;;) {
      const inner = callOf(next.term, next.path, true);
      if (!inner || inner.kind !== 'ctor' || inner.key !== 'Prod.pair' || inner.union.length !== 2 || inner.rest.length !== 2) break;
      parts.push(inner.rest[0]);
      next = inner.rest[1];
    }
    parts.push(next);
    return { k: 'tuple', parts };
  }
  if (c.kind === 'ctor' && c.key === 'Unit.unit' && c.rest.length === 0 && c.union.length === 0) {
    const level = c.levels[0];
    return { k: 'unit', level: level && levelEq(level, lvl(0)) ? undefined : level };
  }
  return undefined;
}

/**
 * A term as plain text, for an error message, written the way it would be written by hand.
 *
 * Brackets go only where the reading would change: a binder or an arrow is loosest and
 * reaches as far right as it can, so it is bracketed anywhere it stands in front of
 * something, which is as the left of an arrow, as the type of a binder, or as what is called.
 *
 * @param prec 0 admits anything; 1 and 2 keep a binder or an arrow out; 3 keeps an application
 *   out too, which is what an argument is
 */
export function showTerm(t: Term, prec = 0): string {
  const wrap = (s: string, at: number) => (prec >= at ? `(${s})` : s);
  switch (t.t) {
    case 'sort':
      return showSort(t.level);
    case 'var':
      return t.name;
    case 'const':
    case 'app': {
      const c = callOf(t);
      const sugar = c && sugarOf(c);
      if (sugar) {
        switch (sugar.k) {
          case 'prod':
            return wrap(`${showTerm(sugar.a.term, 2.5)}*${showTerm(sugar.b.term, 2)}`, 2.5);
          case 'sum':
            return wrap(`${showTerm(sugar.a.term, 2.25)}+${showTerm(sugar.b.term, 2)}`, 2.25);
          case 'sigma':
            return wrap(`(${sugar.name}: ${showTerm(sugar.from.term)})*${showTerm(sugar.to.term, 2)}`, 2.5);
          case 'dpair':
            return `(${sugar.name}: ${showTerm(sugar.from.term)}, ${showTerm(sugar.second.term)})`;
          case 'tuple':
            return `(${sugar.parts.map((i) => showTerm(i.term)).join(', ')})`;
          case 'unit':
            return sugar.level ? `()_${showLevel(sugar.level)}` : '()';
        }
      }
      if (c) {
        const head = showCall(c.name, c.levels, c.union.map((i) => showTerm(i.term)));
        const body = c.recv ? `${showTerm(c.recv.term, 3)}.${head}` : head;
        if (c.rest.length === 0) return body;
        return wrap(`${body} ${c.rest.map((i) => showTerm(i.term, 3)).join(' ')}`, 3);
      }
      const a = t as Extract<Term, { t: 'app' }>;
      return wrap(`${showTerm(a.fn, 2)} ${showTerm(a.arg, 3)}`, 3);
    }
    case 'lam':
      return wrap(
        t.param === DEAD
          ? `${showTerm(t.type, 2)} => ${showTerm(t.body)}`
          : `(${t.param}: ${showTerm(t.type)}) => ${showTerm(t.body)}`,
        1,
      );
    case 'pi':
      // Written the way the author would write it, since this is what an error message holds.
      return wrap(
        isArrow(t)
          ? `${showTerm(t.from, 2)} -> ${showTerm(t.to)}`
          : `(${t.param}: ${showTerm(t.from)}) -> ${showTerm(t.to)}`,
        1,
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
  /** The ones among `levels` that the params' types give, which a call does not write. */
  inferred?: string[];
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
  /**
   * Auto-generated field projections when the family is structure-like. Each is a member
   * under `Name.field`, with a body that eliminates via the recursor. Empty when the family
   * is not a structure, or when it is unit-like (no fields).
   */
  projections: { name: string; short: string; def: Definition }[];
}

/**
 * The Δ entries of an inductive family, after checking that its constructors are ones the
 * recursor can be built for.
 *
 * Registers nothing itself. Three things are checked, each with its own code: that every
 * constructor builds the family at its own levels and parameters (`S042`); that the family
 * occurs in a field only as the whole of it, a direct recursive field (`S043`); and that no
 * field lives in a universe above the family's own (`S044`), which is what keeps `$U : Type_0`
 * with `@U.mk : Type_0 -> $U` from being `Type : Type`. The last is skipped into Prop, which
 * is impredicative.
 *
 * A family whose sort is not provably a `Type` eliminates only into Prop, and its recursor
 * takes no motive level, unless it is a subsingleton: no constructor, or one whose fields are
 * all proofs or fixed by its indices. That is Lean's rule; see SPEC §6.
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
      `the head of "${name}" has to end in a sort, and ends in ${showTerm(result)}`,
      line,
      1,
      undefined,
      'Write it as "Nat: Type_0", or with indices as "Vec_u<A: Type_u>: Nat -> Type_u"',
    );
  }
  const sort = result.level;
  const indexCount = indices.length;
  const isPropItself = levelEq(sort, lvl(0));
  const shape = showCall(
    name,
    levelArgs,
    [...paramNames, ...indices.map(() => '…')],
  );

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
      `"${name}" occurs in ${where} of "${c.name}" in a non-strictly-positive position`,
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
        `"${c.name}" has to build ${shape}, and builds ${showTerm(built)}`,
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
      // The sort the field lives in, which is what tells a proof from data.
      const at = spec.sortOf?.([...params, ...fields.slice(0, k)], f.type);
      if (!isPropItself && spec.sortOf) {
        if (at && !levelLeq(at, sort)) {
          throw new ScrollError(
            E.CTOR_UNIVERSE,
            `the field "${f.name}" of "${c.name}" lives in ${showSort(at)}, above "${name}" in ${showSort(sort)}`,
            c.line,
            1,
            undefined,
            `A field may live no higher than the family it builds; declare "${name}" in a higher universe, or make the field a parameter`,
          );
        }
      }
      specFields.push({
        name: f.name,
        type: f.type,
        recursive,
        recParams: recursive ? recParams : [],
        recIndices: recursive ? recIndices : [],
        proof: at !== undefined && levelEq(at, lvl(0)),
      });
    });
    specs.push({ name: c.name, fields: specFields, resultIndices });
  }

  // Whether the recursor may eliminate into any sort, when the family might be a proposition.
  // Lean's rule: no constructor at all, or one whose every field is a proof or is fixed by the
  // indices it builds. Otherwise the recursor would tell apart proofs of the same proposition.
  const largeElim = (): boolean => {
    if (specs.length === 0) return true;
    if (specs.length > 1) return false;
    const [only] = specs;
    const fixed = new Set<string>();
    for (const r of only.resultIndices) freeVars(r, fixed);
    return only.fields.every((f) => f.proof || fixed.has(f.name));
  };
  // A family not provably a Type eliminates only into Prop, unless `largeElim` says otherwise.
  const intoProp = !levelNeverZero(sort) && !largeElim();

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

  setCallShape(`${name}.rec`, {
    recv: paramNames.length + indexCount,
    hide: paramNames.length + indexCount,
    famLevels: levels.length,
  });
  for (const c of ctors) CTORS.set(c.name, params.length);
  const inferred = [...(spec.inferred ?? [])];

  // Structure-like: one constructor, no indices, no recursive fields. Projections and η follow.
  const structureLike =
    specs.length === 1 && indexCount === 0 && specs[0].fields.every((f) => !f.recursive);
  const sole = structureLike ? specs[0] : undefined;
  const projShorts = sole?.fields.map((f) => f.name) ?? [];
  const ctorShort = sole ? sole.name.slice(name.length + 1) : '';
  if (sole && projShorts.some((s) => isReserved(s) || s === name || s === ctorShort)) {
    const bad = projShorts.find((s) => isReserved(s) || s === name || s === ctorShort)!;
    throw new ScrollError(
      E.BAD_DEFINITION,
      `a field of the structure "${name}" cannot be called "${bad}"`,
      line,
      1,
      undefined,
      'Give the field a binder name that is not reserved and not the constructor, as in "(fst: a) -> (snd: b) -> …"',
    );
  }
  const projNames = projShorts.map((s) => `${name}.${s}`);

  const formerDef: Definition = {
    type: piTelescope(params, piTelescope(indices, result)),
    params: [],
    levels: [...levels],
    inferred,
    structureOf: sole ? { ctor: sole.name, projs: projNames } : undefined,
  };

  const recLevels = motiveLevel === undefined ? [...levels] : [...levels, motiveLevel];
  const recInferred = motiveLevel === undefined ? inferred : [...inferred, motiveLevel];
  const result_ = {
    former: formerDef,
    ctors: ctors.map((c, i) => ({
      name: c.name,
      // Written in the scope of the params, and stored with them Π-prefixed, so a nullary
      // `@List.nil` still takes `A` by arrow.
      def: { type: piTelescope(params, c.type), params: [], levels: [...levels], inferred, ctorOf: { inductive: name, index: i } },
    })),
    recursor: {
      type: applyArgs(v(motive), [...indexVars, v(major)]),
      // The major premise comes straight after the params and indices, so that it is the
      // receiver of a member call (`n.rec<m, z, s>`), and the motive and methods follow.
      params: [
        ...params,
        ...indices,
        { name: major, type: applied(indexVars) },
        { name: motive, type: motiveType },
        ...methodParams,
      ],
      levels: recLevels,
      // The motive's level is read off the motive that a call gives, so it is never written.
      inferred: recInferred,
      recursorOf: { paramNames, indexCount, levelNames: [...levels], ctors: specs },
    },
    indices,
    sort,
    projections: [] as { name: string; short: string; def: Definition }[],
  };

  // One projection per field: `x.fi` eliminates with the recursor, motive landing in the
  // field's type (earlier fields replaced by their projections of the major, for Σ).
  if (sole) {
    const paramVars = paramNames.map((p) => v(p));
    const familyTy = applied([]);
    for (let i = 0; i < sole.fields.length; i++) {
      const short = projShorts[i];
      const full = projNames[i];
      const recv = unused('x', new Set([...paramNames, ...sole.fields.map((f) => f.name), short]));
      const z = unused('z', new Set([recv, ...paramNames, ...sole.fields.map((f) => f.name)]));
      const earlier = new Map<string, Term>(
        sole.fields.slice(0, i).map((f, j) => [f.name, con(projNames[j], [...paramVars, v(z)], levelArgs)]),
      );
      const motiveCod = substMany(sole.fields[i].type, earlier);
      const mot = lam(z, familyTy, motiveCod);
      const method = lamTelescope(
        sole.fields.map((f) => ({ name: f.name, type: f.type })),
        v(sole.fields[i].name),
      );
      // Motive level: the Sort-level the field lives at, when the recursor takes one.
      const fieldSort = spec.sortOf?.([...params, ...sole.fields.slice(0, i)], sole.fields[i].type);
      const callLevels =
        motiveLevel === undefined ? levelArgs : [...levelArgs, fieldSort ?? lvl(0)];
      const body = con(`${name}.rec`, [...paramVars, v(recv), mot, method], callLevels);
      // Declared type: the field's type under the family params, with earlier fields as
      // projections of the receiver — what `x.fi` returns (dependent for Σ).
      const recvEarlier = new Map<string, Term>(
        sole.fields.slice(0, i).map((f, j) => [f.name, con(projNames[j], [...paramVars, v(recv)], levelArgs)]),
      );
      const def: Definition = {
        type: substMany(sole.fields[i].type, recvEarlier),
        params: [...params, { name: recv, type: familyTy }],
        levels: [...levels],
        inferred,
        body,
        memberOf: { owner: name, prefix: params.length },
      };
      setCallShape(full, { recv: def.params.length - 1, hide: params.length, famLevels: levels.length });
      registerLevels(full, def);
      result_.projections.push({ name: full, short, def });
    }
  }

  registerLevels(former, result_.former);
  for (const c of result_.ctors) registerLevels(c.name, c.def);
  registerLevels(`${name}.rec`, result_.recursor);
  return result_;
}

/**
 * ι-reduction: `I.rec<ℓ…, params, indices…, I.cj<ℓ…> params fields…, m, methods…>` becomes the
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
  const ic = info.indexCount;
  const majorAt = p + ic;
  const major = t.args[majorAt];
  const { head, args } = peelApps(weakMajor ? weak(major, delta) : major);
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
  const motiveAt = majorAt + 1;
  const params = t.args.slice(0, p);
  const rest = t.args.slice(motiveAt);
  const avoid = new Set<string>();
  for (const a of params) freeVars(a, avoid);
  for (const a of rest) freeVars(a, avoid);
  for (const a of fieldArgs) freeVars(a, avoid);

  let out: Term = t.args[motiveAt + 1 + j];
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
      const recCall = con(t.name, [...params, ...indices, appliedField, ...rest], t.levels);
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
 * Whether `ty` (already weakened) is a structure-like family applied to its params, and if so
 * its `structureOf`. Used by unit η (zero projections) and by callers that thread a type.
 */
function structureType(
  ty: Term,
  delta: Delta,
): { former: string; info: NonNullable<Definition['structureOf']>; params: Term[]; levels: Level[] } | undefined {
  const { head, args } = peelApps(ty);
  if (head.t !== 'const' || !isFormer(head.name) || head.args.length !== 0) return undefined;
  const info = delta[head.name]?.structureOf;
  if (!info) return undefined;
  return { former: head.name, info, params: args, levels: head.levels };
}

/**
 * Structure η: `c a₁…aₙ ≡ t` when `c` is the lone constructor of a structure and each
 * `aᵢ ≡ t.i` (the i-th recorded projection). With no fields this is unit η for a constructor
 * against any other element. Returns whether the rule applied and succeeded; `undefined` when
 * neither side is a structure constructor application.
 */
function structureEta(
  a: Term,
  b: Term,
  delta: Delta,
  l: Bound,
  r: Bound,
): boolean | undefined {
  const tryOne = (ctorSide: Term, other: Term, cl: Bound, ol: Bound): boolean | undefined => {
    const { head, args } = peelApps(ctorSide);
    if (head.t !== 'const' || head.args.length !== 0) return undefined;
    const cdef = delta[head.name];
    if (!cdef?.ctorOf) return undefined;
    const info = delta[`$${cdef.ctorOf.inductive}`]?.structureOf;
    if (!info || info.ctor !== head.name) return undefined;
    const nParams = CTORS.get(head.name) ?? 0;
    if (args.length !== nParams + info.projs.length) return undefined;
    // Unit-like: the constructor against anything of the structure is defeq.
    if (info.projs.length === 0) return true;
    const params = args.slice(0, nParams);
    const fields = args.slice(nParams);
    return info.projs.every((proj, i) =>
      conv(fields[i], con(proj, [...params, other], head.levels), delta, cl, ol),
    );
  };
  return tryOne(a, b, l, r) ?? tryOne(b, a, r, l);
}

/**
 * Definitional equality: (weak) both sides, match their (form), (conv) the pieces.
 *
 * With operators in the language a type can be written as a redex, so `(\X : * X) Nat` and
 * `Nat` are one type written two ways. Weak-head reduction is enough to see that, and is
 * what keeps conversion from walking under every binder of a large type that was never
 * asked about. λω is strongly normalising, so the loop terminates on well-typed sides.
 *
 * `ty`, when given, is a type both sides are known to have: unit-like structures (one
 * constructor, no fields) then make any two elements definitionally equal. Structure η
 * (`c a₁…aₙ ≡ t` via `aᵢ ≡ t.i`) does not need it when one side is already a constructor.
 */
export function conv(
  a: Term,
  b: Term,
  delta: Delta = {},
  l: Bound = undefined,
  r: Bound = undefined,
  ty?: Type,
): boolean {
  if (sameTerm(a, b, l, r)) return true;
  if (ty) {
    const st = structureType(weak(ty, delta), delta);
    if (st && st.info.projs.length === 0) return true;
  }
  const left = weak(a, delta);
  const right = weak(b, delta);
  if (sameTerm(left, right, l, r)) return true;
  const eta = structureEta(left, right, delta, l, r);
  if (eta !== undefined) return eta;
  const goals = form(left, right, l, r);
  if (!goals) return false;
  return goals.every((g) => conv(g.a, g.b, delta, g.l, g.r));
}

/** @deprecated Prefer `conv`; the name the checker used first. */
export const convertible = conv;

/**
 * Cumulativity: `A ≤ B` after weakening.
 *
 * Sorts follow Sort-level ≤ (Prop ≤ Type_0 ≤ Type_1 ≤ … on concrete numerals). Pi-types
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

/** Where a term ran out, for an error message: after the `=`, inside brackets, after an arrow. */
type Where = 'term' | 'brackets' | 'lambda' | 'argument' | 'annotation' | 'product' | 'sum' | 'case';

const EMPTY: Record<Where, [string, string]> = {
  term: ['A definition with no term on it', 'Write a term after the "=", as in "= (x: Nat) => x"'],
  brackets: ['Nothing between the brackets', 'Write a term inside them, or delete them'],
  lambda: ['A binder with nothing to bind over', 'Write the body after it, as in "(x: Nat) => x"'],
  argument: ['An argument with nothing in it', 'Write a term in it, or take the comma out'],
  annotation: ['A ":" with no type after it', 'Write the type after it, as in "(x: Nat)" or "x: Nat -> Nat"'],
  product: ['A "*" with nothing after it', 'Write the second type after it, as in "Nat*Nat"'],
  sum: ['A "+" with nothing after it', 'Write the second type after it, as in "Nat+Nat"'],
  case: ['A "|" with nothing after it', 'Write another case after it, as in "(a: A) => a | (b: B) => b"'],
};

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** A name read but not yet settled: whether it is a variable, a constant or a former waits for what follows. */
type Head = { k: 'term'; t: Term } | { k: 'name'; name: string; tok: Token };

/** Tokens that end a term, so that nothing is left to start one. */
const ENDS = new Set(['close', 'comma', 'eq', 'colon', 'arrow', 'darrow', 'gt', 'plus']);

/**
 * One recursive descent over one grammar.
 *
 *   term   : iden | sort | "(" term ")" | binder "->" term | binder "=>" term
 *          | term member? ("_" levels)? union? | term term
 *   binder : term | "(" iden ":" term ")"
 *   union  : "<" term ("," term)* ">"
 *   member : "." (iden | number)
 *
 * An application is two terms side by side, left to right. A constant, a type former, a
 * constructor or a member is *called* with its levels after an underscore and its params in
 * the `<…>`, both touching its name; whatever else it is given is applied. A binder is
 * written with its name in brackets, `(x: T) => body`, or without one, `T -> B`, when the
 * name would be dead. What a name means is settled by what is in scope: a bound variable
 * first, then a definition, then an inductive's type former, then a constructor's short name.
 *
 * Nothing is inferred. A `x.name` member call reads the owner off the type that was written
 * for `x` (see `synth`), and a call checks levels and arguments against what the name declares.
 */
class TermParser {
  private i = 0;
  /** The names a binder or a param opened, with the type each was given. */
  private readonly bound = new Map<string, Type>();

  constructor(
    private readonly toks: Token[],
    private readonly at: Token | undefined,
    private readonly ctx: Context | undefined,
    bound: ReadonlyMap<string, Type> = new Map(),
  ) {
    for (const [name, type] of bound) this.bound.set(name, type);
  }

  private fail(code: string, message: string, tok: Token, hint?: string): never {
    throw new ScrollError(code, message, tok.line, columnOf(tok), tok.end + 1, hint);
  }

  /** A definition that is itself a type: written as its name, and never called. */
  private typeLike(def: Definition): boolean {
    return def.params.length === 0 && def.levels.length === 0 && isKind(def.type) && !def.recursorOf;
  }

  /** A name's definition, once an alias has been followed to the long name it stands for. */
  private lookup(name: string): { name: string; def: Definition } | undefined {
    const def = this.ctx?.get(name);
    if (!def) return undefined;
    if (!def.alias) return { name, def };
    const real = this.ctx!.get(def.alias);
    return real ? { name: def.alias, def: real } : undefined;
  }

  /** A name's inductive former, once an alias has been followed: `Nat` is `$Nat`. */
  private formerOf(name: string): { key: string; def: Definition } | undefined {
    const def = this.ctx?.get(`$${name}`);
    if (!def) return undefined;
    if (!def.alias) return { key: `$${name}`, def };
    const real = this.ctx!.get(def.alias);
    return real ? { key: def.alias, def: real } : undefined;
  }

  /** Whether `name` is a variable here: a binder or param, or a definition's own param in its body. */
  private isVar(name: string): boolean {
    return this.bound.has(name) || this.ctx?.get(name)?.local === true;
  }

  /** Whether `name` means anything at all here. */
  private known(name: string): boolean {
    return this.isVar(name) || this.ctx?.get(name) !== undefined || this.ctx?.get(`$${name}`) !== undefined;
  }

  /** Read something with `name` standing for a term of `type`, and then not. */
  private under<T>(name: string, type: Type, f: () => T): T {
    const had = this.bound.get(name);
    this.bound.set(name, type);
    try {
      return f();
    } finally {
      if (had) this.bound.set(name, had);
      else this.bound.delete(name);
    }
  }

  parse(): Term {
    const term = this.term('term', this.at ?? this.toks[0]);
    const rest = this.toks[this.i];
    if (rest) {
      if (rest.kind === 'close') {
        this.fail(E.UNEXPECTED_CLOSE, 'A closing bracket with nothing open to close', rest);
      }
      this.fail(
        E.NOT_A_TERM,
        rest.kind === 'comma'
          ? 'A comma outside brackets, where there is nothing for it to separate'
          : `"${rest.raw}" is not something a term can contain here`,
        rest,
      );
    }
    return term;
  }

  /** Whether a `(name: T)` binder starts here. */
  private binderAhead(): boolean {
    return (
      this.toks[this.i]?.kind === 'open' &&
      this.toks[this.i + 1]?.kind === 'iden' &&
      this.toks[this.i + 2]?.kind === 'colon'
    );
  }

  /** Whether another argument of an application starts here. */
  private startsArg(): boolean {
    const t = this.toks[this.i];
    if (!t) return false;
    if (t.kind === 'iden' || t.kind === 'sort') return true;
    return t.kind === 'open' && !this.binderAhead();
  }

  /**
   * A term: an application, possibly the type of an arrow or of a dead lambda. `->` is a Π
   * and `=>` a lambda, both reaching as far right as they can, which is what lets a body or
   * a codomain need no bracket.
   */
  private term(what: Where, at: Token | undefined): Term {
    this.expectTerm(what, at);
    if (this.binderAhead()) return this.cases(this.binder());
    const lhs = this.sum();
    const next = this.toks[this.i];
    if (next?.kind === 'arrow') {
      this.i++;
      return arrow(lhs, this.term('lambda', next));
    }
    if (next?.kind === 'darrow') {
      this.i++;
      return this.cases(lam(DEAD, lhs, this.term('lambda', next)));
    }
    return lhs;
  }

  /** That a term starts here, which is the one thing an empty place is told by. */
  private expectTerm(what: Where, at: Token | undefined) {
    const first = this.toks[this.i];
    if (first && !ENDS.has(first.kind)) return;
    const [message, hint] = EMPTY[what];
    throw new ScrollError(
      E.EMPTY_TERM,
      message,
      at?.line ?? 1,
      at ? columnOf(at) : 1,
      at?.end ? at.end + 1 : undefined,
      hint,
    );
  }

  /**
   * `A+B`, the sum of two types, which groups to the right below `*`: `A+B+C` is `A+(B+C)`, and
   * `A*B+C` is `(A*B)+C`. Tighter than an arrow.
   */
  private sum(): Term {
    const left = this.product();
    const plus = this.toks[this.i];
    if (plus?.kind !== 'plus') return left;
    this.i++;
    this.expectTerm('sum', plus);
    return this.sumType(left, this.sum(), plus);
  }

  /**
   * `A*B`, the product of two types, which groups to the right: `A*B*C` is `A*(B*C)`. It binds
   * looser than an application and tighter than `+` and an arrow.
   */
  private product(): Term {
    const left = this.application();
    const star = this.toks[this.i];
    if (star?.kind !== 'text' || star.raw !== '*') return left;
    this.i++;
    this.expectTerm('product', star);
    // A binder `(a: A)*B` is handled in binder(); a bare `*` here is the non-dependent product.
    return this.prodType(left, this.product(), star);
  }

  /**
   * Cases `(a: A) => ta | (b: B) => tb | …`: a function out of the sum of the binders' types.
   * Each body has the same type T, and the whole term has type `A+B+… -> T`.
   */
  private cases(first: Term): Term {
    if (this.toks[this.i]?.kind !== 'text' || this.toks[this.i].raw !== '|') return first;
    const arms: { param: string; type: Type; body: Term; at: Token }[] = [];
    const take = (t: Term, at: Token) => {
      if (t.t !== 'lam' || t.param === DEAD) {
        this.fail(E.NOT_A_TERM, 'A case has to be a binder, as in "(a: A) => a"', at, 'Write each case as "(x: T) => body"');
      }
      arms.push({ param: t.param, type: t.type, body: t.body, at });
    };
    take(first, this.toks[this.i]);
    while (this.toks[this.i]?.kind === 'text' && this.toks[this.i].raw === '|') {
      const bar = this.toks[this.i++];
      this.expectTerm('case', bar);
      if (!this.binderAhead()) {
        this.fail(E.NOT_A_TERM, 'A "|" has to be followed by a binder', bar, 'Write it as "(a: A) => a | (b: B) => b"');
      }
      take(this.binder(), bar);
    }
    return this.caseOf(arms);
  }

  /**
   * `(x: T) -> B`, `(x: T) => body`, `(x: T)*B`, or `(x: T, t)`: a Π, a lambda, a Σ, or a
   * dependent pair. The name is in scope for what follows it and nowhere else.
   */
  private binder(): Term {
    const open = this.toks[this.i];
    const name = this.toks[this.i + 1];
    const colon = this.toks[this.i + 2];
    this.i += 3;
    const type = this.term('annotation', colon);
    this.typeNames(type, name);
    // `(x: A, t)` — a dependent pair, the name in scope for the second part.
    if (this.toks[this.i]?.kind === 'comma') {
      const comma = this.toks[this.i++];
      const second = this.under(name.value, type, () => this.term('argument', comma));
      if (this.toks[this.i]?.kind !== 'close') {
        throw new ScrollError(E.UNCLOSED_GROUP, 'An opening bracket with no closing bracket on the line', open.line, columnOf(open), open.end + 1);
      }
      this.i++;
      return this.sigmaPair(name.value, type, second, open);
    }
    if (this.toks[this.i]?.kind !== 'close') {
      throw new ScrollError(E.UNCLOSED_GROUP, 'An opening bracket with no closing bracket on the line', open.line, columnOf(open), open.end + 1);
    }
    this.i++;
    const op = this.toks[this.i];
    if (op?.kind === 'text' && op.raw === '*') {
      this.i++;
      this.expectTerm('product', op);
      const to = this.under(name.value, type, () => this.product());
      return this.sigmaType(name.value, type, to, op);
    }
    if (op?.kind !== 'arrow' && op?.kind !== 'darrow') {
      this.fail(
        E.NOT_A_TERM,
        `"(${name.value}: …)" names a binder, and a binder has to be followed by "->", "=>" or "*"`,
        op ?? colon,
        'Write it as "(x: Nat) -> B", "(x: Nat) => body", "(x: Nat)*B", or "(x: Nat, t)"',
      );
    }
    this.i++;
    const body = this.under(name.value, type, () => this.term('lambda', op));
    return op.kind === 'darrow' ? lam(name.value, type, body) : pi(name.value, type, body);
  }

  /** Two or more terms side by side: `f x y` is `f` applied to `x`, and then to `y`. */
  private application(): Term {
    let fn = this.postfix();
    while (this.startsArg()) fn = app(fn, this.postfix());
    return fn;
  }

  /** That every free name in a type means something, which is what tells a type from prose. */
  private typeNames(t: Type, at: Token) {
    if (!this.ctx) return;
    for (const name of freeVars(t)) {
      if (this.known(name)) continue;
      this.fail(
        E.UNKNOWN_TYPE,
        `"${name}" is not a type anything in scope declares`,
        at,
        `Declare it above, as in "${name}: Type_0 = _", or spell the name as it was declared`,
      );
    }
  }

  /**
   * The constructor a name stands for, if it is one: written in full (`Nat.succ`), or by its
   * short name (`succ`) when nothing nearer is called that and exactly one family has it.
   */
  private ctorKey(name: string, tok: Token): { key: string; def: Definition } | undefined {
    if (!this.ctx || this.isVar(name)) return undefined;
    const hit = this.lookup(name);
    if (hit) return hit.def.ctorOf ? { key: hit.name, def: hit.def } : undefined;
    if (name.includes('.') || this.formerOf(name) || !this.ctx.keys) return undefined;
    const found: string[] = [];
    for (const key of this.ctx.keys()) {
      const def = this.ctx.get(key);
      if (
        def?.ctorOf &&
        !def.alias &&
        (!def.builtin || name === 'inl' || name === 'inr') &&
        key === `${def.ctorOf.inductive}.${name}`
      ) {
        found.push(key);
      }
    }
    if (found.length > 1) {
      this.fail(
        E.AMBIGUOUS_CONSTRUCTOR,
        `"${name}" is a constructor of more than one family: ${found.join(', ')}`,
        tok,
        `Write it in full, as in "${found[0]}"`,
      );
    }
    return found.length === 1 ? { key: found[0], def: this.ctx.get(found[0])! } : undefined;
  }

  /** How many params a constructor's family has, which is what its `<…>` holds. */
  private ctorParams(def: Definition): string[] {
    const info = def.ctorOf && this.ctx?.get(`${def.ctorOf.inductive}.rec`)?.recursorOf;
    return info ? info.paramNames : [];
  }

  /** `name_levels<params>`, written out for a hint: what a call to this definition looks like. */
  private callHint(name: string, levels: string[], params: string[]): string {
    return `${name}${levels.length === 0 ? '' : `_${levels.join(',')}`}${params.length === 0 ? '' : `<${params.join(', ')}>`}`;
  }

  /** A constructor named with nothing after it: fine when its family takes no levels and no params. */
  private bareCtor(key: string, def: Definition, name: string, tok: Token): Term {
    const params = this.ctorParams(def);
    if (params.length === 0 && def.levels.length === 0) return con(key, []);
    return this.fail(
      E.CALL_NEEDS_ARGS,
      `"${name}" is a constructor of a family that takes ${count(this.writtenNames(def).length, 'universe level')} and ${count(params.length, 'param')}, so it has to be given them`,
      tok,
      `Write them straight after it, as in "${this.callHint(name, this.writtenNames(def), params)}"`,
    );
  }

  /** The error for a member or a recursor named as though it were a constant. */
  private memberNeedsReceiver(name: string, tok: Token): never {
    const short = name.slice(name.lastIndexOf('.') + 1);
    return this.fail(
      E.NO_MEMBER,
      `"${name}" is a member, so it is called on a value, as in "x.${short}"`,
      tok,
      'A member takes the family it belongs to as its receiver, before the dot',
    );
  }

  /**
   * A member or the recursor as a first-class function: every param is a binder, and the body
   * is the constant applied to them. For the recursor the binders are the family's params and
   * indices, then the motive, the methods and the major premise — the order a call writes —
   * while the constant underneath keeps major before motive, which is what ι expects.
   */
  private asFunction(key: string, def: Definition): Term {
    const info = def.recursorOf;
    const levels: Level[] = def.levels.map((n) => ({ l: 'param', name: n }));
    if (!info) {
      return lamTelescope(def.params, con(key, def.params.map((p) => v(p.name)), levels));
    }
    const p = info.paramNames.length + info.indexCount;
    const major = def.params[p];
    const rest = def.params.slice(p + 1); // motive, methods
    const written = [...def.params.slice(0, p), ...rest, major];
    const stored = [
      ...def.params.slice(0, p).map((q) => v(q.name)),
      v(major.name),
      ...rest.map((q) => v(q.name)),
    ];
    return lamTelescope(written, con(key, stored, levels));
  }

  /** Reorder a recursor's call args from written order (motive, methods, major) into storage order. */
  private recArgs(def: Definition, args: Term[]): Term[] {
    const info = def.recursorOf!;
    const p = info.paramNames.length + info.indexCount;
    // args: params, indices, motive, methods…, major
    const head = args.slice(0, p);
    const major = args[args.length - 1];
    const mid = args.slice(p, args.length - 1);
    return [...head, major, ...mid];
  }

  /** What a name means when nothing follows it: a variable, a constant of no params, or a former. */
  private bare(h: { name: string; tok: Token }): Term {
    const { name, tok } = h;
    if (!this.ctx || this.isVar(name)) return v(name);
    const hit = this.lookup(name);
    if (hit) {
      if (hit.def.ctorOf) return this.bareCtor(hit.name, hit.def, name, tok);
      if (hit.def.memberOf || hit.def.recursorOf) return this.asFunction(hit.name, hit.def);
      if (this.typeLike(hit.def)) return v(hit.name);
      if (hit.def.params.length === 0 && hit.def.levels.length === 0) return con(hit.name, []);
      this.fail(
        E.CALL_NEEDS_ARGS,
        `"${name}" is a constant, so it has to be called`,
        tok,
        `Write its levels and arguments straight after the name, as in "${this.callHint(name, this.writtenNames(hit.def), hit.def.params.map((p) => p.name))}"`,
      );
    }
    const found = this.formerOf(name);
    if (found) {
      const former = found.def;
      if (former.levels.length > 0) {
        this.fail(
          E.BAD_ARITY,
          `"${name}" takes ${count(former.levels.length, 'universe level')}, which a bare name has nowhere to write`,
          tok,
          `Write it as "${this.callHint(name, this.writtenNames(former), [])}"`,
        );
      }
      return con(found.key, []);
    }
    const ctor = this.ctorKey(name, tok);
    if (ctor) return this.bareCtor(ctor.key, ctor.def, name, tok);
    return v(name);
  }

  /** Settle a head that nothing more is said about. */
  private finish(h: Head): Term {
    if (h.k === 'term') return h.t;
    return this.bare(h);
  }

  /** Whether the next token is a `_`, touching what came before it. */
  private underAhead(): boolean {
    const t = this.toks[this.i];
    return t?.kind === 'under' && this.i > 0 && t.start === this.toks[this.i - 1].end;
  }

  /** Whether the next token is a `<`, touching what came before it. */
  private ltAhead(): boolean {
    const t = this.toks[this.i];
    return t?.kind === 'lt' && this.i > 0 && t.start === this.toks[this.i - 1].end;
  }

  /**
   * Whether a level starts at `j` in a list of them that has gone on past a comma, when there
   * is no scope to say how many there are: a number, or a name that is not about to take a
   * type (`a: …`), which is how the next param of a head is told from the next level.
   */
  private levelFollows(j: number): boolean {
    const t = this.toks[j];
    if (t?.kind === 'number') return true;
    return t?.kind === 'iden' && this.toks[j + 1]?.kind !== 'colon';
  }

  /** Take the `_` that is next, which has to have its first level touching it. */
  private takeUnder() {
    const under = this.toks[this.i];
    this.i++;
    const first = this.toks[this.i];
    if (!first || first.start !== under.end) {
      throw new ScrollError(
        E.BAD_TYPE,
        'A "_" has to be followed by a universe level, with no space between',
        under.line,
        columnOf(under),
        under.end + 1,
        'Write it as "Type_0", "Prod_u,v" or "id_1"',
      );
    }
  }

  /**
   * `_levels`, the `_` being the next token: `count` universe levels with a comma between, since
   * it is the definition that says how many a name takes. With no scope there is no telling, so
   * the list goes on while what follows a comma could be one more.
   */
  private levelsAfterUnder(count: number | undefined): Level[] {
    this.takeUnder();
    const out = [this.level()];
    for (;;) {
      if (this.toks[this.i]?.kind !== 'comma') break;
      // Past the count, only a numeral goes on: a term is never one, so it is one level too many
      // and the caller says so, rather than leaving the comma for someone else to trip over.
      const more =
        count === undefined ? this.levelFollows(this.i + 1) : out.length < count || this.toks[this.i + 1]?.kind === 'number';
      if (!more) break;
      this.i++;
      out.push(this.level());
    }
    return out;
  }

  /** `<a, b, …>`, the `<` already consumed: terms, and at least one. */
  private unionTerms(open: Token): Term[] {
    if (this.toks[this.i]?.kind === 'gt') {
      throw new ScrollError(
        E.BAD_TYPE,
        'Empty angle brackets',
        open.line,
        columnOf(open),
        open.end + 1,
        'Write an argument in them, or leave the brackets off',
      );
    }
    const terms: Term[] = [];
    for (;;) {
      terms.push(this.term('argument', this.toks[this.i - 1] ?? open));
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
      return terms;
    }
  }

  /**
   * A name and what touches it: `_levels` and then `<args>`, either or both. A definition is
   * given exactly its levels and its params, a type former its levels and then whatever it is
   * being applied to, and a constructor the levels and params of its family, with its fields
   * left to be applied. Without either the name is left as it is, to be settled by what follows.
   */
  private callName(h: { name: string; tok: Token }): Head {
    const hasUnder = this.underAhead();
    if (!hasUnder && !this.ltAhead()) return { k: 'name', ...h };
    const { name, tok } = h;
    const mark = this.toks[this.i];
    if (!this.ctx) {
      // No scope: only the shape matters, so what is written is read and what it means is not.
      if (hasUnder) this.levelsAfterUnder(undefined);
      let terms: Term[] = [];
      if (this.ltAhead()) terms = this.unionTerms(this.toks[this.i++]);
      return { k: 'term', t: applyArgs(v(name), terms) };
    }
    if (this.isVar(name)) {
      this.fail(E.BAD_ARITY, `"${name}" is a variable, and a variable takes no levels and no <…>`, mark, 'Apply it to its arguments side by side');
    }
    const direct = this.lookup(name);
    const ck = direct ? undefined : this.ctorKey(name, tok);
    const hit = direct ?? (ck && { name: ck.key, def: ck.def });
    const found = hit ? undefined : this.formerOf(name);
    const def = hit?.def ?? found?.def;
    if (!def) {
      this.fail(
        E.UNKNOWN_CONSTANT,
        `"${name}" is not defined anywhere this term can see`,
        tok,
        `Define it above, as in "${name}: <type> = …", or spell the name as it was defined`,
      );
    }
    if (hit && this.typeLike(def)) {
      this.fail(E.BAD_ARITY, `"${name}" is a type, and takes no levels and nothing in <…>`, mark, `Write it as "${name}" and apply it side by side`);
    }
    // A member is the function of its params; the recursor is too, with motive-methods-major order.
    if (hit && (def.memberOf || def.recursorOf)) {
      const named = this.writtenNames(def);
      const want = named.length;
      let written: Level[] = [];
      if (hasUnder) {
        if (want === 0) this.fail(E.BAD_ARITY, `"${name}" takes no universe levels to write`, mark);
        written = this.levelsAfterUnder(want);
      }
      if (written.length !== want) {
        this.fail(E.BAD_ARITY, `"${name}" takes ${count(want, 'universe level')}, and was given ${written.length}`, tok);
      }
      const params = def.recursorOf
        ? (() => {
            const info = def.recursorOf!;
            const p = info.paramNames.length + info.indexCount;
            return [...def.params.slice(0, p), ...def.params.slice(p + 1), def.params[p]].map((q) => q.name);
          })()
        : def.params.map((q) => q.name);
      let terms: Term[] = [];
      if (this.ltAhead()) terms = this.unionTerms(this.toks[this.i++]);
      if (terms.length !== params.length) {
        this.fail(
          E.BAD_ARITY,
          def.recursorOf
            ? `"${name}" takes ${count(params.length, 'argument')} in <…> (motive, methods, then the major premise), and was given ${terms.length}`
            : `"${name}" takes ${count(params.length, 'argument')} in <…>, and was given ${terms.length}`,
          tok,
          `Write it as "${this.callHint(name, named, params)}"`,
        );
      }
      const known = new Map<string, Level>(named.map((n, i) => [n, written[i]]));
      // Fill levels against the written order of params.
      const tele = def.recursorOf
        ? (() => {
            const info = def.recursorOf!;
            const p = info.paramNames.length + info.indexCount;
            return [...def.params.slice(0, p), ...def.params.slice(p + 1), def.params[p]];
          })()
        : def.params;
      const levels = this.fillLevels(def, known, tele, terms, new Map(), name, tok);
      const args = def.recursorOf ? this.recArgs(def, terms) : terms;
      return { k: 'term', t: con(hit.name, args, levels) };
    }
    const params = hit?.def.ctorOf ? this.ctorParams(def) : def.params.map((p) => p.name);
    // The levels a call writes are the ones the params' types do not say; those are worked out below.
    const named = this.writtenNames(def);
    const want = named.length;
    let written: Level[] = [];
    if (hasUnder) {
      if (want === 0) {
        this.fail(
          E.BAD_ARITY,
          `"${name}" takes no universe levels${def.levels.length > 0 ? ' to write: its params give them' : ''}`,
          mark,
          `Write it as "${this.callHint(name, [], params)}"`,
        );
      }
      written = this.levelsAfterUnder(want);
    }
    if (written.length !== want) {
      this.fail(
        E.BAD_ARITY,
        `"${name}" takes ${count(want, 'universe level')}, and was given ${written.length}`,
        tok,
        `Write it as "${this.callHint(name, named, params)}"`,
      );
    }
    let terms: Term[] = [];
    if (this.ltAhead()) terms = this.unionTerms(this.toks[this.i++]);
    const known = new Map<string, Level>(named.map((n, i) => [n, written[i]]));
    if (found) {
      const levels = this.fillLevels(def, known, this.pisOf(def.type), terms, new Map(), name, tok);
      return { k: 'term', t: applyArgs(con(found.key, [], levels), terms) };
    }
    if (terms.length !== params.length) {
      this.fail(
        E.BAD_ARITY,
        hit!.def.ctorOf
          ? `"${name}" takes ${count(params.length, 'param')} of its family in <…>, and was given ${terms.length}`
          : `"${name}" takes ${count(params.length, 'argument')} in <…>, and was given ${terms.length}`,
        tok,
        `Write it as "${this.callHint(name, named, params)}"`,
      );
    }
    const tele = hit!.def.ctorOf ? this.pisOf(def.type) : def.params;
    const levels = this.fillLevels(def, known, tele, terms, new Map(), name, tok);
    return { k: 'term', t: hit!.def.ctorOf ? applyArgs(con(hit!.name, [], levels), terms) : con(hit!.name, terms, levels) };
  }

  /** The levels of a definition that a call writes: all of them but the ones its params give. */
  private writtenNames(def: Definition, from = 0): string[] {
    const inferred = def.inferred ?? [];
    return def.levels.slice(from).filter((n) => !inferred.includes(n));
  }

  /** The leading Π binders of a type, as params. */
  private pisOf(type: Term): Param[] {
    const out: Param[] = [];
    for (let t = type; t.t === 'pi'; t = t.to) out.push({ name: t.param, type: t.from });
    return out;
  }

  /** What the checker knows at this point: the variables bound so far and the scope's locals. */
  private gamma(): Param[] {
    const out: Param[] = [];
    const ctx = this.ctx;
    for (const k of ctx?.keys?.() ?? []) {
      const d = ctx!.get(k);
      if (d?.local && !d.alias) out.push({ name: k, type: d.type });
    }
    for (const [name, type] of this.bound) out.push({ name, type });
    return out;
  }

  /** Δ as the parser sees it: whatever the scope can look up. */
  private delta(): Delta {
    const ctx = this.ctx;
    return new Proxy({} as Delta, {
      get: (_, k) => (typeof k === 'string' ? ctx?.get(k) : undefined),
      has: (_, k) => typeof k === 'string' && ctx?.get(k) !== undefined,
    });
  }

  /** The type an argument has, as far as it can be told, which is not at all if it is ill-typed. */
  private typeOfArg(t: Term): Term | undefined {
    try {
      const r = check(this.gamma(), t, this.delta());
      return r.deriv?.type;
    } catch {
      return undefined;
    }
  }

  /**
   * Every level of a call, in the order its definition has them: the ones that were written
   * are in `known`, and the rest are read off the args. `tele` is the params the args fill
   * and `sub` what is already known of the names those params' types may use.
   *
   * What the args say about a level is a floor: `Type_u` is met by `Prop` and by `Type_3`
   * alike, so `u` is the largest the args need, and nothing larger. An arg that is ill-typed
   * says nothing, and is left to the checker to reject. A level that no arg is given for is
   * an error, since nothing could say it.
   */
  private fillLevels(
    def: Definition,
    known: Map<string, Level>,
    tele: Param[],
    args: Term[],
    sub: Map<string, Term>,
    name: string,
    at: Token,
  ): Level[] {
    const inferred = (def.inferred ?? []).filter((n) => !known.has(n));
    if (inferred.length === 0) return def.levels.map((n) => known.get(n) ?? lvl(0));
    const pattern = new Map<string, Level>(known);
    for (const n of inferred) pattern.set(n, { l: 'param', name: `?${n}` });
    const unknown = (n: string) => n.startsWith('?') && inferred.includes(n.slice(1));
    const found = new Map<string, Level[]>();
    const delta = this.delta();
    const seen = new Set<string>();
    const earlier = new Map(sub);
    for (let i = 0; i < args.length && i < tele.length; i++) {
      const pt = substMany(substLevels(tele[i].type, pattern), earlier);
      earlier.set(tele[i].name, args[i]);
      const names = termLevelNames(pt).filter(unknown);
      if (names.length === 0) continue;
      names.forEach((n) => seen.add(n.slice(1)));
      const got = this.typeOfArg(args[i]);
      if (got) matchLevels(pt, got, unknown, found, delta);
    }
    const lost = inferred.filter((n) => !seen.has(n));
    if (lost.length > 0) {
      this.fail(
        E.BAD_ARITY,
        `"${name}" is not given what says its universe level ${lost.join(', ')}, which its params have to be written for`,
        at,
        'Give every param whose type mentions it',
      );
    }
    return def.levels.map((n) => {
      const got = known.get(n);
      if (got) return got;
      const cands = found.get(`?${n}`) ?? [];
      return cands.length === 0 ? lvl(0) : normalizeLevel(cands.reduce((a, b): Level => ({ l: 'max', a, b })));
    });
  }

  /**
   * `Prod<a, b>` for two types, the levels read off them as they are for a call. A type whose
   * own type cannot be told says nothing, so what it was written in is not a product.
   */
  private prodType(a: Term, b: Term, at: Token): Term {
    if (!this.ctx) return applyArgs(v('Prod'), [a, b]);
    const found = this.formerOf('Prod');
    if (!found) this.fail(E.UNKNOWN_TYPE, '"*" is the product, and nothing here defines "Prod"', at);
    for (const side of [a, b]) {
      if (this.typeOfArg(side) === undefined) {
        this.fail(E.NOT_A_TERM, `"${showTerm(side)}" is not a type here, so it has no product`, at, 'Write a type on each side of the "*", as in "Nat*Nat"');
      }
    }
    const levels = this.fillLevels(found.def, new Map(), this.pisOf(found.def.type), [a, b], new Map(), 'Prod', at);
    return applyArgs(con(found.key, [], levels), [a, b]);
  }

  /**
   * `k<A0, A1, …, An> a` — the k-th injection into `A0+A1+…+An`. Nested to the right, so
   * `0` is inl, and `k>0` is inr of the (k-1)-th injection into the tail.
   */
  private sumInj(num: Token): Term {
    const index = parseInt(num.value, 10);
    const open = this.toks[this.i];
    if (open?.kind !== 'lt') this.fail(E.BAD_ARITY, 'An injection takes its summands in <…>', num);
    this.i++;
    const parts = this.unionTerms(open);
    if (parts.length < 2) this.fail(E.BAD_ARITY, 'An injection needs at least two summands in <…>', num);
    if (index >= parts.length) {
      this.fail(E.BAD_ARITY, `a sum of ${parts.length} has no injection ${index}`, num, `Its injections are 0 to ${parts.length - 1}`);
    }
    // The value being injected follows beside.
    if (!this.startsArg()) this.fail(E.CALL_NEEDS_ARGS, `"${num.value}<…>" takes the value it injects beside it`, num);
    const value = this.postfix();
    const inj = (k: number, tys: Term[], val: Term): Term => {
      const left = tys[0];
      const right = tys.length === 2 ? tys[1] : tys.slice(1).reduceRight((b, a) => this.sumType(a, b, num));
      if (k === 0) {
        // inl<left, right> val
        if (!this.ctx) return applyArgs(v('Sum.inl'), [left, right, val]);
        const def = this.ctx.get('Sum.inl')!;
        const levels = this.fillLevels(def, new Map(), this.pisOf(def.type), [left, right], new Map(), 'Sum.inl', num);
        return applyArgs(con('Sum.inl', [], levels), [left, right, val]);
      }
      const inner = tys.length === 2 ? val : inj(k - 1, tys.slice(1), val);
      if (!this.ctx) return applyArgs(v('Sum.inr'), [left, right, inner]);
      const def = this.ctx.get('Sum.inr')!;
      const levels = this.fillLevels(def, new Map(), this.pisOf(def.type), [left, right], new Map(), 'Sum.inr', num);
      return applyArgs(con('Sum.inr', [], levels), [left, right, inner]);
    };
    return inj(index, parts, value);
  }

  /** `Sum<a, b>` for two types, levels read off them as for a product. */
  private sumType(a: Term, b: Term, at: Token): Term {
    if (!this.ctx) return applyArgs(v('Sum'), [a, b]);
    const found = this.formerOf('Sum');
    if (!found) this.fail(E.UNKNOWN_TYPE, '"+" is the sum, and nothing here defines "Sum"', at);
    for (const side of [a, b]) {
      if (this.typeOfArg(side) === undefined) {
        this.fail(E.NOT_A_TERM, `"${showTerm(side)}" is not a type here, so it has no sum`, at, 'Write a type on each side of the "+", as in "Nat+Nat"');
      }
    }
    const levels = this.fillLevels(found.def, new Map(), this.pisOf(found.def.type), [a, b], new Map(), 'Sum', at);
    return applyArgs(con(found.key, [], levels), [a, b]);
  }

  /** `Sigma<A, (x: A) => B>` for a dependent pair type. */
  private sigmaType(name: string, from: Type, to: Type, at: Token): Term {
    const fam = lam(name, from, to);
    if (!this.ctx) return applyArgs(v('Sigma'), [from, fam]);
    const found = this.formerOf('Sigma');
    if (!found) this.fail(E.UNKNOWN_TYPE, '"*" after a binder is Sigma, and nothing here defines "Sigma"', at);
    const levels = this.fillLevels(found.def, new Map(), this.pisOf(found.def.type), [from, fam], new Map(), 'Sigma', at);
    return applyArgs(con(found.key, [], levels), [from, fam]);
  }

  /** `Sigma.sigma<A, (x:A)=>B> x t` for a dependent pair. */
  private sigmaPair(name: string, from: Type, second: Term, at: Token): Term {
    const secondTy = this.typeOfArg(second);
    if (secondTy === undefined) {
      this.fail(E.NOT_A_TERM, `"${showTerm(second)}" has no type that can be told, so it cannot be paired`, at);
    }
    // B may mention the name: the family is (name: from) => typeof(second) with name free in secondTy
    // typeOfArg already saw name in scope, so secondTy may contain it as a free var / const.
    const fam = lam(name, from, secondTy!);
    if (!this.ctx) return applyArgs(v('Sigma.sigma'), [from, fam, v(name), second]);
    const def = this.ctx.get('Sigma.sigma');
    if (!def) this.fail(E.UNKNOWN_CONSTANT, 'A dependent pair is "Sigma.sigma", and nothing here defines it', at);
    const levels = this.fillLevels(def!, new Map(), this.pisOf(def!.type), [from, fam], new Map(), 'Sigma.sigma', at);
    return applyArgs(con('Sigma.sigma', [], levels), [from, fam, v(name), second]);
  }

  /**
   * `(a: A) => ta | (b: B) => tb | …` as `(x: A+B+…) => x.rec<…>`. Nested sums to the right;
   * each method is the corresponding arm, with nested recs for the tail when there are more
   * than two.
   */
  private caseOf(arms: { param: string; type: Type; body: Term; at: Token }[]): Term {
    if (arms.length < 2) this.fail(E.NOT_A_TERM, 'A case distinction needs at least two arms', arms[0]?.at ?? this.toks[0]);
    const armType = (arm: { param: string; type: Type; body: Term }) => {
      const fn = lam(arm.param, arm.type, arm.body);
      const ty = this.typeOfArg(fn);
      return ty?.t === 'pi' ? ty.to : undefined;
    };
    const bodyTy = armType(arms[0]);
    if (bodyTy === undefined) {
      this.fail(E.NOT_A_TERM, `"${showTerm(arms[0].body)}" has no type that can be told`, arms[0].at);
    }
    for (let i = 1; i < arms.length; i++) {
      const got = armType(arms[i]);
      if (got === undefined || !sameTerm(got, bodyTy!)) {
        this.fail(
          E.NOT_A_TERM,
          `each case has to return the same type; this one has type ${got ? showTerm(got) : '…'}, where ${showTerm(bodyTy!)} was wanted`,
          arms[i].at,
        );
      }
    }
    const sum = arms.map((a) => a.type).reduceRight((b, a) => this.sumType(a, b, arms[0].at));
    const major = unused('x', new Set(arms.map((a) => a.param)));
    const motive = lam(major, sum, bodyTy!);
    // Build nested rec from the left: for A+(B+C), method_inl = arm0, method_inr = case of rest.
    const method = (from: number): Term => {
      const arm = arms[from];
      if (from === arms.length - 1) return lam(arm.param, arm.type, arm.body);
      if (from === arms.length - 2) {
        return lam(arm.param, arm.type, arm.body); // handled as pair of methods below
      }
      // More than two remaining: inr case is itself a case on the tail sum.
      return method(from); // placeholder, replaced below
    };
    void method;
    // For n arms, build: rec with inl-method = arm0 and inr-method = cases(arms[1..]) as a lambda on the tail sum.
    const build = (from: number, ty: Type): Term => {
      const arm = arms[from];
      if (from === arms.length - 1) return lam(arm.param, arm.type, arm.body);
      const tail = arms.slice(from + 1).map((a) => a.type).reduceRight((b, a) => this.sumType(a, b, arm.at));
      const inlM = lam(arm.param, arm.type, arm.body);
      const inrParam = unused('s', new Set([arm.param, major, ...arms.map((a) => a.param)]));
      const inrBody =
        from + 1 === arms.length - 1
          ? app(lam(arms[from + 1].param, arms[from + 1].type, arms[from + 1].body), v(inrParam))
          : app(build(from + 1, tail), v(inrParam));
      // Actually for the last two, both are direct methods. For more, inr is (s: tail) => s.rec<...>
      if (from + 2 >= arms.length) {
        const inrM = lam(arms[from + 1].param, arms[from + 1].type, arms[from + 1].body);
        const levels = this.fillLevels(
          this.ctx!.get('Sum.rec')!,
          new Map(),
          this.ctx!.get('Sum.rec')!.params.slice(2), // skip a,b params for fill from motive? 
          [motive, inlM, inrM],
          new Map([['a', arm.type], ['b', arms[from + 1].type]]),
          'Sum.rec',
          arm.at,
        );
        // Simpler: use member call on a fresh variable of type Sum.
        return undefined as unknown as Term;
      }
      return undefined as unknown as Term;
    };
    void build;
    // Simpler approach: eta as (x: sum) => x.rec<motive, methods...> with nested methods.
    return this.caseRec(arms, sum, bodyTy!, major, motive);
  }

  /** The recursor form of a case distinction, nested for n > 2. */
  private caseRec(
    arms: { param: string; type: Type; body: Term; at: Token }[],
    sum: Type,
    bodyTy: Type,
    major: string,
    motive: Term,
  ): Term {
    const go = (from: number, ty: Type): Term => {
      const left = arms[from].type;
      const inlM = lam(arms[from].param, left, arms[from].body);
      if (from === arms.length - 2) {
        const right = arms[from + 1].type;
        const inrM = lam(arms[from + 1].param, right, arms[from + 1].body);
        const mot = lam(major, this.sumType(left, right, arms[from].at), bodyTy);
        return this.sumRec(left, right, mot, inlM, inrM, arms[from].at);
      }
      const restArms = arms.slice(from + 1);
      const right = restArms.map((a) => a.type).reduceRight((b, a) => this.sumType(a, b, arms[from].at));
      const inrParam = unused('s', new Set([major, ...arms.map((a) => a.param)]));
      const nested = go(from + 1, right);
      // nested : right -> bodyTy, so inr method is (s: right) => nested s
      const inrM = lam(inrParam, right, app(nested, v(inrParam)));
      const mot = lam(major, this.sumType(left, right, arms[from].at), bodyTy);
      return this.sumRec(left, right, mot, inlM, inrM, arms[from].at);
    };
    const elim = go(0, sum);
    // elim : sum -> bodyTy as a lambda? sumRec returns the rec const applied... we need a function.
    // Return (major: sum) => elim major, if elim is the rec partially applied... 
    // Better: sumRec returns λ(x: sum). x.rec<mot, inl, inr>
    return elim;
  }

  /** `(x: A+B) => x.rec<motive, inlM, inrM>` as a term of type `A+B -> T`. */
  private sumRec(a: Type, b: Type, motive: Term, inlM: Term, inrM: Term, at: Token): Term {
    const sum = this.sumType(a, b, at);
    const x = unused('x', new Set());
    // Prefer member form so levels come from the receiver's type.
    const recv = v(x);
    // Build via member: need synth to work. Construct the const directly.
    const def = this.ctx?.get('Sum.rec');
    if (!def || !this.ctx) {
      return lam(x, sum, applyArgs(app(v('.rec'), recv), [motive, inlM, inrM]));
    }
    const levels = this.fillLevels(def, new Map(), def.params.slice(3), [motive, inlM, inrM], new Map([[def.params[0].name, a], [def.params[1].name, b], [def.params[2].name, recv]]), 'Sum.rec', at);
    // args in storage order: a, b, major, motive, inlM, inrM
    return lam(x, sum, con('Sum.rec', [a, b, v(x), motive, inlM, inrM], levels));
  }

  /** `Prod.pair<A, B> a b` for two terms, `A` and `B` being the types they are written with. */
  private pairOf(a: Term, b: Term, at: Token): Term {
    if (!this.ctx) return applyArgs(v('Prod.pair'), [a, b]);
    const def = this.ctx.get('Prod.pair');
    if (!def) this.fail(E.UNKNOWN_CONSTANT, 'A pair is "Prod.pair", and nothing here defines it', at);
    const types = [a, b].map((side) => {
      const type = this.typeOfArg(side);
      if (type === undefined) {
        this.fail(E.NOT_A_TERM, `"${showTerm(side)}" has no type that can be told, so it cannot be paired`, at, 'Every part of a tuple has to be a term whose type is written');
      }
      return type;
    });
    const levels = this.fillLevels(def!, new Map(), this.pisOf(def!.type), types, new Map(), 'Prod.pair', at);
    return applyArgs(con('Prod.pair', [], levels), [...types, a, b]);
  }

  /** `(a, b, c)`, which is `Prod.pair a (Prod.pair b c)`: two parts or more, grouped to the right. */
  private tuple(parts: Term[], at: Token): Term {
    let acc = parts[parts.length - 1];
    for (let k = parts.length - 2; k >= 0; k--) acc = this.pairOf(parts[k], acc, at);
    return acc;
  }

  /** `()`, the only thing of type `Unit`: at level `0` unless a `_ℓ` touches the bracket. */
  private unit(close: Token): Term {
    const levels = this.underAhead() ? this.levelsAfterUnder(1) : [lvl(0)];
    if (!this.ctx) return v('()');
    if (!this.ctx.get('Unit.unit')) this.fail(E.UNKNOWN_CONSTANT, '"()" is "Unit.unit", and nothing here defines it', close);
    if (levels.length !== 1) this.fail(E.BAD_ARITY, `"()" takes one universe level, and was given ${levels.length}`, close, 'Write it as "()_0"');
    return con('Unit.unit', [], levels);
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
        'Write two levels in them, as in "max<u,v>"',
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

  /**
   * One level: an atom, then zero or more `+ number` postfixes.
   *
   * `max<a,b>` and `imax<a,b>` are the level operators: a name that touches a `<` is one of
   * them, which a level is the only place to write, so no declared name gets in their way.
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
      const next = this.toks[this.i + 1];
      if ((t.value === 'max' || t.value === 'imax') && next?.kind === 'lt' && next.start === t.end) {
        this.i += 2;
        const args = this.levels(next);
        if (args.length !== 2) {
          throw new ScrollError(
            E.BAD_TYPE,
            `"${t.value}" takes exactly two levels, and was given ${args.length}`,
            t.line,
            columnOf(t),
            t.end + 1,
            `Write it as "${t.value}<a,b>"`,
          );
        }
        return { l: t.value === 'max' ? 'max' : 'imax', a: args[0], b: args[1] };
      }
      if (t.value === 'max' || t.value === 'imax') {
        throw new ScrollError(
          E.BAD_TYPE,
          `"${t.value}" takes two levels, written in angle brackets`,
          t.line,
          columnOf(t),
          t.end + 1,
          `Write it as "${t.value}<a,b>"`,
        );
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
      'A level is a number, a name, "max<a,b>", "imax<a,b>", or one of those plus a number',
    );
  }

  /**
   * After a `Type` / `Sort` keyword: a `_` touching it, and then exactly one level. `Prop`
   * takes none.
   */
  private sortTerm(kw: Token): Term {
    if (kw.value === 'Prop') {
      if (this.underAhead()) {
        throw new ScrollError(
          E.BAD_TYPE,
          'Prop takes no universe level',
          kw.line,
          columnOf(kw),
          kw.end + 1,
          'Write Prop on its own; Type_ℓ and Sort_ℓ are the leveled sorts',
        );
      }
      return PROP;
    }
    if (!this.underAhead()) {
      throw new ScrollError(
        E.BAD_TYPE,
        `"${kw.value}" needs a universe level after an underscore`,
        kw.line,
        columnOf(kw),
        kw.end + 1,
        `Write it as "${kw.value}_0" or "${kw.value}_u"`,
      );
    }
    this.takeUnder();
    const level = this.level();
    // Type_ℓ is Sort-level ℓ+1; Sort_ℓ is Sort-level ℓ.
    if (kw.value === 'Type') return sortAt(normalizeLevel({ l: 'add', base: level, n: 1 }));
    return sortAt(level);
  }

  /**
   * The type of a term, read off the syntax alone — nothing is inferred here beyond what was
   * written: a variable is what its binder said, a call is its declared type, and an
   * application is the codomain with the argument put in. Enough to know whose member a
   * `.name` after it is.
   */
  private synth(t: Term): Type | undefined {
    switch (t.t) {
      case 'var': {
        const local = this.ctx?.get(t.name);
        return this.bound.get(t.name) ?? (local?.local ? local.type : undefined);
      }
      case 'const': {
        if (isFormer(t.name)) return undefined;
        const def = this.ctx?.get(t.name);
        if (!def || def.recursorOf || def.params.length !== t.args.length || def.levels.length !== t.levels.length) {
          return undefined;
        }
        const type = substLevels(def.type, new Map(def.levels.map((n, i): [string, Level] => [n, t.levels[i]])));
        return substMany(type, new Map(def.params.map((p, i): [string, Term] => [p.name, t.args[i]])));
      }
      case 'app': {
        const f = this.synth(t.fn);
        return f?.t === 'pi' ? subst(f.to, f.param, t.arg) : undefined;
      }
      default:
        return undefined;
    }
  }

  /**
   * A type that is a defined constant applied to all its params, as `And<a, b>` is for
   * `And<a, b>: Type_0 = Prod_0,0<a, b>`, is read as what it is defined as, until it is a
   * family. So a term of `And<a, b>` has the members of `Prod`.
   */
  private unfoldToFamily(type: Type | undefined): Type | undefined {
    for (let fuel = 0; type && fuel < 32; fuel++) {
      const { head, args } = peelApps(type);
      if (head.t !== 'const' || isFormer(head.name)) return type;
      const def = this.ctx?.get(head.name);
      if (!def?.body || def.recursorOf || def.ctorOf || def.memberOf) return type;
      if (def.params.length !== head.args.length || def.levels.length !== head.levels.length || args.length !== 0) return type;
      const body = substLevels(def.body, new Map(def.levels.map((n, i): [string, Level] => [n, head.levels[i]])));
      type = substMany(body, new Map(def.params.map((p, i): [string, Term] => [p.name, head.args[i]])));
    }
    return type;
  }

  /** The name of the family a type is, which is what owns its members. */
  private ownerOf(type: Type): string | undefined {
    const { head } = peelApps(type);
    return head.t === 'const' && isFormer(head.name) ? head.name.slice(1) : undefined;
  }

  /**
   * The `_levels` after a member's name, which are the levels it declares beyond its family's. The
   * recursor's motive level is not one: it is read off the motive. The family's own come
   * from the receiver's type.
   */
  private memberLevels(name: Token, full: string, extra: number): Level[] {
    if (this.underAhead()) {
      if (extra === 0) {
        this.fail(E.BAD_ARITY, `"${full}" takes no universe levels of its own after the dot`, this.toks[this.i], `Write it as "x.${name.value}"`);
      }
      const levels = this.levelsAfterUnder(extra);
      if (levels.length !== extra) {
        this.fail(E.BAD_ARITY, `"${full}" takes ${count(extra, 'universe level')} after the dot, and was given ${levels.length}`, name);
      }
      return levels;
    }
    if (extra > 0) {
      this.fail(
        E.BAD_ARITY,
        `"${full}" takes ${count(extra, 'universe level')} of its own, which are written after the dot`,
        name,
        `Write it as "x.${name.value}_${Array<string>(extra).fill('v').join(',')}"`,
      );
    }
    return [];
  }

  /** The `<…>` after a member's name and levels, which holds exactly `want` terms and is there only if `want` is more than none. */
  private memberUnion(name: Token, full: string, want: number, hint: string): Term[] {
    if (!this.ltAhead()) {
      if (want > 0) {
        this.fail(E.CALL_NEEDS_ARGS, `"${full}" takes ${count(want, 'argument')} in <…> straight after it`, name, hint);
      }
      return [];
    }
    const open = this.toks[this.i++];
    if (want === 0) this.fail(E.BAD_ARITY, `"${full}" takes nothing in <…>`, open, `Write it as "x.${name.value}", and apply it to what follows`);
    const items = this.unionTerms(open);
    if (items.length !== want) {
      this.fail(E.BAD_ARITY, `"${full}" takes ${count(want, 'argument')} in <…>, and was given ${items.length}`, name, hint);
    }
    return items;
  }

  /** Whether a type is a product `Prod<A, B>`, which is what a tuple's type is made of. */
  private isProd(type: Type | undefined): type is Type {
    if (!type) return false;
    const { head, args } = peelApps(type);
    return head.t === 'const' && head.name === '$Prod' && args.length === 2;
  }

  /**
   * `x.0`, `x.1`, …: the parts of a tuple. A tuple type `A*B*C` is `A*(B*C)`, so the parts are
   * the types along that spine to its right, and `x.k` is the `k`-th of them: `fst` after `k`
   * steps of `snd`, except the last part, which is the last `snd` itself. `x.fst` and `x.snd`
   * stay the two halves of one `Prod`, whatever either half is.
   */
  private projection(t: Term, dot: Token, num: Token): Term {
    const index = parseInt(num.value, 10);
    if (!this.ctx) return app(v(`.${num.value}`), t);
    const spine: Type[] = [];
    for (let type = this.unfoldToFamily(this.synth(t)); this.isProd(type); ) {
      spine.push(type);
      type = this.unfoldToFamily(peelApps(type).args[1]);
    }
    if (spine.length === 0) {
      this.fail(
        E.NO_MEMBER,
        `".${num.value}" takes a part of a tuple, and nothing says that what is before the dot is one`,
        dot,
        'A tuple has the type A*B, and its parts are .0, .1, … from the left',
      );
    }
    const parts = spine.length + 1;
    if (index >= parts) {
      this.fail(E.NO_MEMBER, `a tuple of ${count(parts, 'part')} has no part ${index}`, num, `Its parts are .0 to .${parts - 1}`);
    }
    const step = (which: 'fst' | 'snd', type: Type, of: Term): Term => {
      const { head, args } = peelApps(type);
      return con(`Prod.${which}`, [...args, of], head.t === 'const' ? head.levels : []);
    };
    let at = t;
    for (let k = 0; k < index; k++) at = step('snd', spine[k], at);
    return index < parts - 1 ? step('fst', spine[index], at) : at;
  }

  /**
   * `x.name`: the constant `Owner.name` with `x` as its last argument, where `Owner` is the
   * family that `x`'s type is. A member takes the family's params from `x`'s type and `x`
   * itself as its last param; the ones between are in the `<…>` that follows, and what it is
   * given past the receiver is applied to the result, so `x.add y`. The recursor takes the
   * major premise there, after the params and indices, which are read off the type too, so
   * `n.rec<m, z, s>` gives the motive and the methods.
   */
  private member(t: Term, dot: Token, name: Token): Term {
    // Without scope there is nothing to look a member up in: this is a first, syntactic read.
    if (!this.ctx) {
      if (this.underAhead()) this.levelsAfterUnder(undefined);
      const items = this.ltAhead() ? this.unionTerms(this.toks[this.i++]) : [];
      return applyArgs(app(v(`.${name.value}`), t), items);
    }
    const type = this.unfoldToFamily(this.synth(t));
    const owner = type && this.ownerOf(type);
    if (!type || !owner) {
      this.fail(
        E.NO_MEMBER,
        `"${name.value}" is a member call, and nothing says what family the term before the dot is of`,
        dot,
        `Write it as a call of the constant itself, as in "Owner.${name.value}<x>"`,
      );
    }
    const full = `${owner}.${name.value}`;
    const def = this.ctx.get(full);
    const { head, args: targs } = peelApps(type);
    const hlevels = head.t === 'const' ? head.levels : [];
    if (!def || !(def.recursorOf || def.memberOf || def.ctorOf)) {
      this.fail(
        E.NO_MEMBER,
        `"${owner}" has no member "${name.value}"`,
        name,
        `Define it inside the body of "${owner}", as in "${name.value}: ${owner} -> … = …"`,
      );
    }
    if (def.levels.length < hlevels.length) {
      this.fail(E.NO_MEMBER, `"${full}" takes universe levels that the type of what is before the dot does not supply`, name);
    }
    const ownWritten = this.writtenNames(def, hlevels.length);
    const written = this.memberLevels(name, full, ownWritten.length);
    const known = new Map<string, Level>();
    def.levels.slice(0, hlevels.length).forEach((n, i) => known.set(n, hlevels[i]));
    ownWritten.forEach((n, i) => known.set(n, written[i]));
    // What the member's own params say of its own levels is worked out once they are read.
    const levelsFor = (tele: Param[], args: Term[], sub: Map<string, Term>) =>
      this.fillLevels(def, known, tele, args, sub, name.value, name);
    const levels = [...hlevels, ...written];
    const info = def.recursorOf;
    if (info) {
      const p = info.paramNames.length + info.indexCount;
      if (targs.length !== p) {
        this.fail(E.NO_MEMBER, `the type of what is before the dot is not "${owner}" applied to all its params and indices`, dot);
      }
      const want = def.params.length - p - 1;
      const items = this.memberUnion(name, full, want, `Write it as "x.${name.value}<motive, methods…>": the motive, then a method for each constructor`);
      // The motive's level is the one its type says: the smallest sort the motive lands in.
      const sub = new Map(def.params.slice(0, p + 1).map((q, i): [string, Term] => [q.name, i < p ? targs[i] : t]));
      return con(full, [...targs, t, ...items], levelsFor(def.params.slice(p + 1), items, sub));
    }
    if (def.memberOf) {
      const prefix = def.memberOf.prefix;
      if (targs.length < prefix) {
        this.fail(E.NO_MEMBER, `"${full}" takes params that the type of what is before the dot does not supply`, name);
      }
      // The member's own params come first and the receiver is the last, so a type that names
      // one of them can be the receiver's: the `<…>` fills the first, and what is given past
      // the receiver is applied to the result by the caller.
      const own = def.params.length - prefix - 1;
      const items = this.memberUnion(
        name,
        full,
        own,
        `Write it as "x.${name.value}<${def.params.slice(prefix, prefix + own).map((q) => q.name).join(', ')}>"`,
      );
      const sub = new Map(def.params.slice(0, prefix).map((q, i): [string, Term] => [q.name, targs[i]]));
      return con(full, [...targs.slice(0, prefix), ...items, t], levelsFor(def.params.slice(prefix, prefix + own), items, sub));
    }
    // A constructor, which is a function: its params are applied first, and then `x`.
    const rec = this.ctx.get(`${owner}.rec`)?.recursorOf;
    const params = rec ? rec.paramNames.length : 0;
    this.memberUnion(name, full, 0, '');
    return app(applyArgs(con(full, [], hlevels), targs.slice(0, params)), t);
  }

  /**
   * A primary term and what can follow it: a name's levels and `<…>`, and members.
   *
   * A `.name` after a name that is not a variable is first tried as a longer name, so
   * `Nat.succ` is the constant and `n.succ` is a member call on `n`. The `_` and the `<` of
   * a call have to touch what they follow, so `f<x>` is a call and `f <x>` is a mistake
   * rather than a different reading.
   */
  private postfix(): Term {
    let h = this.primary();
    for (;;) {
      if (h.k === 'name') h = this.callName(h);
      const tok = this.toks[this.i];
      if (!tok) break;
      const prevEnd = this.toks[this.i - 1].end;
      const m = this.toks[this.i + 1];
      if (tok.kind === 'text' && tok.raw === '.' && tok.start === prevEnd && m?.kind === 'number' && m.start === tok.end) {
        const t = this.finish(h);
        this.i += 2;
        h = { k: 'term', t: this.projection(t, tok, m) };
        continue;
      }
      if (tok.kind === 'text' && tok.raw === '.' && tok.start === prevEnd && m?.kind === 'under' && m.start === tok.end && this.toks[this.i + 2]?.value === REC) {
        this.fail(E.NO_MEMBER, 'The recursor is written "rec", with no underscore', m, `Write it as "x.${REC}<motive, methods…>"`);
      }
      if (tok.kind === 'text' && tok.raw === '.' && tok.start === prevEnd && m?.kind === 'iden' && m.start === tok.end) {
        if (h.k === 'name' && this.ctx && !this.isVar(h.name.split('.')[0])) {
          const longer = `${h.name}.${m.value}`;
          if (this.ctx.get(longer) || this.ctx.get(`$${longer}`)) {
            h = { k: 'name', name: longer, tok: h.tok };
            this.i += 2;
            continue;
          }
        }
        const t = this.finish(h);
        this.i += 2;
        h = { k: 'term', t: this.member(t, tok, m) };
        continue;
      }
      if ((tok.kind === 'lt' || tok.kind === 'under') && tok.start === prevEnd) {
        this.fail(
          E.BAD_ARITY,
          'Only a name takes levels and <…>',
          tok,
          'Apply anything else to its arguments side by side',
        );
      }
      break;
    }
    return this.finish(h);
  }

  private primary(): Head {
    const t = this.toks[this.i];
    switch (t.kind) {
      case 'sort':
        this.i++;
        return { k: 'term', t: this.sortTerm(t) };
      case 'number': {
        // `0<A,B,C> a` — the k-th injection into the sum of the types in <…>.
        if (this.toks[this.i + 1]?.kind === 'lt' && this.toks[this.i + 1].start === t.end) {
          this.i++;
          return { k: 'term', t: this.sumInj(t) };
        }
        return this.fail(E.NOT_A_TERM, `"${t.raw}" is not something a term can contain`, t, 'A numeral is a universe level, or the injection 0<A,B> a into a sum');
      }
      case 'iden':
        this.i++;
        return { k: 'name', name: t.value, tok: t };
      case 'open': {
        this.i++;
        // `()` is the unit, and nothing else may be empty.
        const shut = this.toks[this.i];
        if (shut?.kind === 'close') {
          this.i++;
          return { k: 'term', t: this.unit(shut) };
        }
        const parts = [this.term('brackets', t)];
        // `(a, b)` is a pair, and a comma is only ever the sign of one.
        while (this.toks[this.i]?.kind === 'comma') {
          const comma = this.toks[this.i++];
          parts.push(this.term('argument', comma));
        }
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
        return { k: 'term', t: parts.length === 1 ? parts[0] : this.tuple(parts, t) };
      }
      case 'lambda':
      case 'all':
        return this.fail(
          E.NOT_A_TERM,
          `"${t.raw}" is not something a term can contain`,
          t,
          'A binder is written "(x: Nat) => body" for a lambda, "(x: Nat) -> B" for a Π',
        );
      case 'const':
      case 'ind':
        return this.fail(
          E.NOT_A_TERM,
          `"${t.raw}" is not something a term can contain`,
          t,
          `A constant or an inductive is written by its name, with no sigil: "${t.value}"`,
        );
      default:
        return this.fail(
          E.NOT_A_TERM,
          `"${t.raw}" is not something a term can contain`,
          t,
          'A term is a name, brackets, a call f<x>, two terms side by side, "(x: T) => body", "T -> B", Prop, Type_ℓ or Sort_ℓ',
        );
    }
  }

  /** A type starting where the parser stands, stopping where it stops being one. */
  type(from: number): { type: Type; next: number } {
    this.i = from;
    const at = this.toks[from - 1] ?? this.toks[from];
    try {
      const type = this.term('annotation', at);
      this.typeNames(type, this.toks[from] ?? at);
      return { type, next: this.i };
    } catch (e) {
      // Read as a type, what is not a term is not a type, and what calls an unknown name
      // names an unknown type; that is what lets a sentence with a colon in it stay prose.
      const code = (e as { code?: string }).code;
      if (code === E.NOT_A_TERM || code === E.EMPTY_TERM) throw retag(e as ScrollError, E.BAD_TYPE);
      if (code === E.UNKNOWN_CONSTANT) throw retag(e as ScrollError, E.UNKNOWN_TYPE);
      throw e;
    }
  }
}

const retag = (e: ScrollError, code: string) =>
  new ScrollError(code, e.message, e.line, e.column, e.endColumn, e.hint);

/**
 * A term, from the words after the `=`.
 *
 * `at` is what to point at when there is nothing there to parse. `ctx`, when given, is what
 * the names in the term are looked up in — a definition hands one over, so that a call to
 * something undefined is an error there, while prose mentioning `@Name` is only prose.
 * `bound` are the names the definition's own params opened, with the type each was given,
 * which a definition of the same name does not reach past.
 */
export const parseTerm = (toks: Token[], at?: Token, ctx?: Context, bound?: Kinds): Term =>
  new TermParser(toks, at, ctx, bound).parse();

/**
 * A type starting at `toks[i]`, with the index of the first token past it.
 *
 * The type is a term, and stops at the first word that cannot continue one — a comma, an
 * `=`, a closing bracket — which is what lets a type sit in front of the rest of a line.
 */
export const parseTypeAt = (
  toks: Token[],
  i: number,
  at: Token,
  ctx?: Context,
  bound?: Kinds,
): { type: Type; next: number } => new TermParser(toks, at, ctx, bound).type(i);
