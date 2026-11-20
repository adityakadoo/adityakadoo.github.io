/**
 * Simple types.
 *
 *   type : iden | "(" type ")" | type "->" type | "*"
 *
 * `->` associates to the right, so `A -> B -> C` is `A -> (B -> C)`, which is the reading
 * that makes a curried function's type read as its argument list. `[fix]` the sketch gave
 * no bracketed form; without one a left-nested arrow cannot be written at all, so a domain
 * that is itself a function — `(Nat -> Nat) -> Nat` — would be unsayable. Brackets group
 * and do nothing else, exactly as they do in a term.
 *
 * `*` is the type of a type. It is only ever the whole type: `@Nat : *` declares a base
 * type, and `* -> *` is refused, because nothing in the grammar could apply it.
 *
 * A base type is an `iden` naming a constant declared `: *`. There is no inference anywhere
 * in the language, so every type is written out, and a name nothing declares is an error
 * rather than a new type conjured on the spot.
 *
 * Like `term.ts` this is plain data and plain functions: a `Type` is JSON, because the
 * browser type-checks and has to be handed one.
 */

import { E, ScrollError } from './errors';
import { columnOf, type Token } from './tokens';

export type Type =
  | { k: 'base'; name: string }
  | { k: 'arrow'; from: Type; to: Type }
  | { k: 'star' };

export const base = (name: string): Type => ({ k: 'base', name });
export const arrow = (from: Type, to: Type): Type => ({ k: 'arrow', from, to });
export const STAR: Type = { k: 'star' };

export const isStar = (t: Type): boolean => t.k === 'star';

/** Structural equality, which is all a simple type needs: there is nothing to unify. */
export function sameType(a: Type, b: Type): boolean {
  if (a.k === 'base' && b.k === 'base') return a.name === b.name;
  if (a.k === 'arrow' && b.k === 'arrow') return sameType(a.from, b.from) && sameType(a.to, b.to);
  return a.k === 'star' && b.k === 'star';
}

/** A type as plain text, for an error message. Brackets only where the reading changes. */
export function showType(t: Type, right = false): string {
  if (t.k === 'star') return '*';
  if (t.k === 'base') return t.name;
  const s = `${showType(t.from, true)} -> ${showType(t.to)}`;
  // Arrows group rightwards, so only a domain that is itself an arrow needs brackets.
  return right ? `(${s})` : s;
}

/** Every base name the type mentions, so a checker can report the one that is unknown. */
export function baseNames(t: Type, into = new Set<string>()): Set<string> {
  if (t.k === 'base') into.add(t.name);
  else if (t.k === 'arrow') {
    baseNames(t.from, into);
    baseNames(t.to, into);
  }
  return into;
}

/** Whether a name is in scope as a base type, i.e. declared by some `@Name : *`. */
export type KnownType = (name: string) => boolean;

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
  if (type.k !== 'star') {
    const star = starWithin(type);
    if (star) {
      throw new ScrollError(
        E.STAR_IN_TYPE,
        'A "*" inside a type, where only a type of its own can be one',
        toks[i].line,
        columnOf(toks[i]),
        (toks[next - 1] ?? toks[i]).end + 1,
        'Write "*" on its own to declare a type; a type made of "*" has nothing that could apply it',
      );
    }
  }
  return { type, next };
}

const starWithin = (t: Type): boolean =>
  t.k === 'star' || (t.k === 'arrow' && (starWithin(t.from) || starWithin(t.to)));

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
    'A type is a declared name, an arrow between two of them, or "*"',
  );
}
