/**
 * Second-order types.
 *
 *   type : iden | "(" type ")" | type "->" type | quant typing type | "*"
 *
 * `->` associates to the right, so `A -> B -> C` is `A -> (B -> C)`, which is the reading
 * that makes a curried function's type read as its argument list. `[fix]` the sketch gave
 * no bracketed form; without one a left-nested arrow cannot be written at all, so a domain
 * that is itself a function — `(Nat -> Nat) -> Nat` — would be unsayable. Brackets group
 * and do nothing else, exactly as they do in a term.
 *
 * `&x : A B` is one binder covering two things, which is how the λ-cube writes them both.
 * What it means depends on what `A` is, and the two readings are the two rules that make
 * this λ2 rather than anything larger:
 *
 *   `&x : A B`   A a type   the type of a function from `A` to `B`, written `A -> B`
 *   `&X : * B`   the sort   the type of a term abstracted over a type, written `ΠX.B`
 *
 * In the first, `x` can never be used: `B` is a type, a type is built from type names, and
 * a term variable is not one. The binder is therefore dead, and the written form folds to a
 * plain `arrow` with the name dropped. Letting `x` occur there would be types depending on
 * terms, which is a different and far larger system than terms depending on types.
 *
 * So the surface has one binder and this AST has two nodes, each saying what the thing *is*.
 * Only `all` binds anything, so only `all` needs α-equality and capture-avoiding
 * substitution, and `Nat -> Nat` compares as itself however it was written.
 *
 * `*` is the sort of a type, not a type. It is never built into one: it stands as the whole
 * of a declaration `@Nat : *`, as a binder's annotation in `\X : *`, and as the domain of a
 * `&` — and nowhere else, because nothing in the grammar could apply `* -> *`.
 *
 * A base type is an `iden` naming a constant declared `: *`, or a type variable some binder
 * opened. There is no inference anywhere in the language, so every type is written out, and
 * a name nothing declares is an error rather than a new type conjured on the spot.
 *
 * Like `term.ts` this is plain data and plain functions, so a `Type` is JSON.
 */

import { E, ScrollError } from './errors';
import { columnOf, type Token } from './tokens';

export type Type =
  | { k: 'base'; name: string }
  | { k: 'arrow'; from: Type; to: Type }
  | { k: 'all'; param: string; body: Type }
  | { k: 'star' };

export const base = (name: string): Type => ({ k: 'base', name });
export const arrow = (from: Type, to: Type): Type => ({ k: 'arrow', from, to });
export const all = (param: string, body: Type): Type => ({ k: 'all', param, body });
export const STAR: Type = { k: 'star' };

export const isStar = (t: Type): boolean => t.k === 'star';

/**
 * Equality up to the names of bound type variables, so `ΠX.X -> X` is `ΠY.Y -> Y`.
 *
 * Two binders are the same when they were opened at the same point, which `depth` counts.
 * A free name stands for itself and is compared by name; a bound one is compared by the
 * depth it was bound at, which is what makes the name itself not matter.
 */
export function sameType(a: Type, b: Type, l: Bound = undefined, r: Bound = undefined): boolean {
  if (a.k === 'star' || b.k === 'star') return a.k === b.k;
  if (a.k === 'base' && b.k === 'base') {
    const i = boundAt(l, a.name);
    const j = boundAt(r, b.name);
    return i === undefined && j === undefined ? a.name === b.name : i === j;
  }
  if (a.k === 'arrow' && b.k === 'arrow') {
    return sameType(a.from, b.from, l, r) && sameType(a.to, b.to, l, r);
  }
  if (a.k === 'all' && b.k === 'all') {
    return sameType(a.body, b.body, { name: a.param, up: l }, { name: b.param, up: r });
  }
  return false;
}

/** The binders open over a point, innermost first. */
type Bound = { name: string; up: Bound } | undefined;

const boundAt = (b: Bound, name: string, depth = 0): number | undefined =>
  !b ? undefined : b.name === name ? depth : boundAt(b.up, name, depth + 1);

/** A type as plain text, for an error message. Brackets only where the reading changes. */
export function showType(t: Type, right = false): string {
  if (t.k === 'star') return '*';
  if (t.k === 'base') return t.name;
  if (t.k === 'all') {
    // Written the way the author would write it, since this is what an error message holds.
    const s = `&${t.param} : * ${showType(t.body)}`;
    // A `Π` runs to the end of its context, so anything to its left has to bracket it.
    return right ? `(${s})` : s;
  }
  const s = `${showType(t.from, true)} -> ${showType(t.to)}`;
  // Arrows group rightwards, so only a domain that is itself an arrow needs brackets.
  return right ? `(${s})` : s;
}

/** Every base name the type mentions, bound ones included, for reporting an unknown one. */
export function baseNames(t: Type, into = new Set<string>()): Set<string> {
  if (t.k === 'base') into.add(t.name);
  else if (t.k === 'arrow') {
    baseNames(t.from, into);
    baseNames(t.to, into);
  } else if (t.k === 'all') baseNames(t.body, into);
  return into;
}

/** The type variables a type uses but does not bind. */
export function freeTypes(t: Type, into = new Set<string>(), bound: string[] = []): Set<string> {
  if (t.k === 'base') {
    if (!bound.includes(t.name)) into.add(t.name);
  } else if (t.k === 'arrow') {
    freeTypes(t.from, into, bound);
    freeTypes(t.to, into, bound);
  } else if (t.k === 'all') freeTypes(t.body, into, [...bound, t.param]);
  return into;
}

/**
 * `t[X₁ := A₁, …]`, all at once, renaming any binder that would capture a free name of
 * something going in. A fresh name counts up from the one it came from, as a term's does.
 */
export function substTypes(t: Type, into: Map<string, Type>): Type {
  if (into.size === 0) return t;
  switch (t.k) {
    case 'star':
      return t;
    case 'base':
      return into.get(t.name) ?? t;
    case 'arrow':
      return arrow(substTypes(t.from, into), substTypes(t.to, into));
    case 'all': {
      // Shadowed: the binder's own name is a different variable from this point down.
      const live = new Map(into);
      live.delete(t.param);
      if (live.size === 0) return t;

      const incoming = new Set<string>();
      for (const a of live.values()) freeTypes(a, incoming);
      if (!incoming.has(t.param)) return all(t.param, substTypes(t.body, live));

      // The binder would catch a name going in, so move the binder aside first.
      const fresh = freshType(t.param, freeTypes(t.body, incoming));
      const moved = substTypes(t.body, new Map([[t.param, base(fresh)]]));
      return all(fresh, substTypes(moved, live));
    }
  }
}

/** `t[X := by]`, which is what instantiating a `Π` does. */
export const substType = (t: Type, name: string, by: Type): Type =>
  substTypes(t, new Map([[name, by]]));

/** The first of `X`, `X_1`, `X_2`, … that is not taken. The base loses its own subscript. */
function freshType(name: string, taken: Set<string>): string {
  const stem = name.replace(/_\d+$/, '');
  for (let i = 1; ; i++) {
    const tried = `${stem}_${i}`;
    if (!taken.has(tried)) return tried;
  }
}

/**
 * Whether a name is in scope as a type: declared by some `@Name : *`, or opened by a binder.
 *
 * Binders are passed separately from the declarations because they come and go as the
 * parser descends, while the declarations are fixed for the whole term.
 */
export type KnownType = (name: string) => boolean;

/** A `KnownType` widened by the type variables a binder has opened over this point. */
export const withBound = (known: KnownType | undefined, bound: ReadonlySet<string>): KnownType | undefined =>
  known && ((name: string) => bound.has(name) || known(name));

/**
 * A type starting at `toks[i]`, with the index of the first token past it.
 *
 * The type is taken greedily: it runs as far right as `->` keeps it going, and stops at the
 * first token that cannot continue one. That is what lets a type sit in front of a term with
 * no bracket between them, as in `\x : Nat -> Nat f x`, where the type is `Nat -> Nat` and
 * the body is `f x`.
 */
export function parseTypeAt(
  toks: Token[],
  i: number,
  at: Token,
  known?: KnownType,
): { type: Type; next: number } {
  const { type, next } = arrowType(toks, i, at, known);
  if (type.k !== 'star' && starWithin(type)) {
    throw new ScrollError(
      E.STAR_IN_TYPE,
      'A "*" inside a type, where only a type of its own can be one',
      toks[i].line,
      columnOf(toks[i]),
      (toks[next - 1] ?? toks[i]).end + 1,
      'Write "*" on its own to declare a type, or as the annotation of a binder abstracting over one',
    );
  }
  return { type, next };
}

// A `*` reaches this only as something a type was built out of: the two places it may stand
// inside one, a `&`'s domain and a binder's annotation, are both consumed before the type
// they belong to is built.
const starWithin = (t: Type): boolean =>
  t.k === 'star' ||
  (t.k === 'arrow' && (starWithin(t.from) || starWithin(t.to))) ||
  (t.k === 'all' && starWithin(t.body));

function arrowType(
  toks: Token[],
  i: number,
  at: Token,
  known?: KnownType,
): { type: Type; next: number } {
  const left = atomType(toks, i, at, known);
  if (toks[left.next]?.kind !== 'arrow') return left;
  // Right-associative, so the tail is read as one type rather than folded in.
  const right = arrowType(toks, left.next + 1, toks[left.next], known);
  return { type: arrow(left.type, right.type), next: right.next };
}

/**
 * `&x : A B`, where what it builds depends on what `A` is.
 *
 * A domain of `*` opens a type variable over the body, which is a `Π`. Any other domain
 * cannot be used by the body at all, so the binder is dropped and what is left is an arrow.
 * Both halves are greedy, the annotation first and then the body, so neither needs a
 * bracket to say where it ends: `&X : * X -> X` stops its annotation at `*`, because `*` is
 * never part of an arrow, and runs its body to the end of the context.
 */
function allType(
  toks: Token[],
  i: number,
  at: Token,
  known?: KnownType,
): { type: Type; next: number } {
  const name = toks[i].value;
  if (toks[i + 1]?.kind !== 'colon') {
    throw new ScrollError(
      E.BAD_TYPE,
      `"&${name}" with no type after it`,
      toks[i].line,
      columnOf(toks[i]),
      toks[i].end + 1,
      `Write what it ranges over, as in "&${name} : * ..." over a type, or "&${name} : Nat ..." over a term`,
    );
  }
  const over = arrowType(toks, i + 2, toks[i + 1], known);
  const inner = over.type.k === 'star' ? withBound(known, new Set([name])) : known;
  const body = arrowType(toks, over.next, toks[over.next - 1], inner);
  return {
    type: over.type.k === 'star' ? all(name, body.type) : arrow(over.type, body.type),
    next: body.next,
  };
}

function atomType(
  toks: Token[],
  i: number,
  at: Token,
  known?: KnownType,
): { type: Type; next: number } {
  const t = toks[i];
  if (!t) {
    throw new ScrollError(
      E.BAD_TYPE,
      'A ":" with no type after it',
      at.line,
      columnOf(at),
      at.end + 1,
      'Write the type after it, as in ": Nat" or ": Nat -> Nat"',
    );
  }
  if (t.kind === 'star') return { type: STAR, next: i + 1 };
  if (t.kind === 'all') return allType(toks, i, at, known);
  if (t.kind === 'open') {
    const inner = arrowType(toks, i + 1, t, known);
    if (toks[inner.next]?.kind !== 'close') {
      throw new ScrollError(
        E.UNCLOSED_GROUP,
        'An opening bracket with no closing bracket on the line',
        t.line,
        columnOf(t),
        t.end + 1,
      );
    }
    return { type: inner.type, next: inner.next + 1 };
  }
  if (t.kind === 'iden') {
    if (known && !known(t.value)) {
      throw new ScrollError(
        E.UNKNOWN_TYPE,
        `"${t.value}" is not a type anything in scope declares`,
        t.line,
        columnOf(t),
        t.end + 1,
        `Declare it above with "@${t.value} : *", or spell the name as it was declared`,
      );
    }
    return { type: base(t.value), next: i + 1 };
  }
  throw new ScrollError(
    E.BAD_TYPE,
    `"${t.value}" is not a type`,
    t.line,
    columnOf(t),
    t.end + 1,
    'A type is a declared name, an arrow, a "&" over a type or a term, or "*"',
  );
}
