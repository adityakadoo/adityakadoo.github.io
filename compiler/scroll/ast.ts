/**
 * The syntax tree.
 *
 * Five block kinds. Four of them are prose, and which one a run of lines becomes is decided
 * entirely by its shape:
 *
 *   line      one line on its own                        -> a paragraph
 *   heading   one line owning an indented body           -> a section
 *   list      two or more lines, bodies optional         -> a bulleted list
 *   quote     an indented body with no line above it     -> a blockquote
 *
 * A heading and a list item are the same production, `line` plus an indented body; they are
 * told apart by how many of them stand together. That is the one rule worth remembering.
 *
 * The last two are not prose and take no part in any of that. A `term` is a line opening
 * with `=`; it stands alone, owns no body, and ends whatever run it lands in. A `defn` is
 * `name_levels<params>: type` with an `= rhs` or a body, which is what puts a constant in scope.
 *
 * Every node keeps the tokens it was written with, so the renderer can reproduce a line
 * exactly, spacing included.
 */
import type { Definition, Delta, Kinds, Param, Term, Type } from './term';
import type { Token } from './tokens';

/** Where a node sits in the file, for diagnostics and for source mapping. */
export interface Span {
  /** 1-based line the node starts on. */
  line: number;
  /** 1-based line it ends on, its body included. */
  endLine: number;
}

/** A paragraph: one line of words, owning nothing. */
export interface LineBlock extends Span {
  kind: 'line';
  words: Token[];
}

/** A line owning an indented body, standing alone in its run. */
export interface HeadingBlock extends Span {
  kind: 'heading';
  words: Token[];
  children: Block[];
}

/** An indented body with no line above it to own it. */
export interface QuoteBlock extends Span {
  kind: 'quote';
  children: Block[];
}

/** Two or more lines standing together. Each may own a body of its own. */
export interface ListBlock extends Span {
  kind: 'list';
  items: ListItem[];
}

export interface ListItem extends Span {
  words: Token[];
  /** The indented body, when the item has one. Empty otherwise. */
  children: Block[];
}

/**
 * A term line: the params that type its free variables, then `=`, then the term.
 *
 * This is the start of a derivation. The params are Γ at the root of it, which is why a
 * term line has to declare every free variable in its term — there is nowhere else a type
 * for one could come from.
 */
export interface TermBlock extends Span {
  kind: 'term';
  term: Term;
  /** Γ at the root of the derivation. */
  params: Param[];
  /** The type variables the params opened, which the definition's head may also use. */
  bound: Kinds;
  /** The type the definition this line defines declared for itself, if it is in one. */
  expect?: Type;
  /** The constants the term can reach, so the page can check and reduce it. */
  delta: Delta;
  /** `= _`: the line says a definition has nothing to unfold, and there is no term to check. */
  blank?: true;
}

/**
 * `name<u…, params>: type = rhs`, or with a body in place of the `= rhs`: a definition.
 *
 * Typing on the head is required. With a body holding a term line it is **descriptive** —
 * the line says what the constant is, and its params are what a call has to supply. With no
 * term line it is **axiomatic**: the type is all that is said, the constant never unfolds,
 * and being param-less it is nullary.
 *
 * `@Nat : Type_0` declares a base type rather than a term. Universe polymorphism is written
 * with explicit level parameters on the head. Prefer `$Nat` for inductives — that registers
 * a type former and a recursor rather than a bare type axiom.
 */
export interface DefnBlock extends Span {
  kind: 'defn';
  name: string;
  /**
   * For a constructor or a member of an inductive, that inductive's name: `name` is then the
   * full `Owner.name`, and the page shows the short one.
   */
  owner?: string;
  /** Universe level parameter names from the head, which a constructor has none of; empty when none. */
  levels: string[];
  /** The type written on the head; always present. */
  declared: Type;
  /** From the term line in the body; empty for an axiom. */
  params: Param[];
  children: Block[];
  /** The right-hand side, when the body held a term line. */
  body?: Term;
}

/**
 * `Name_u…<params>: indices -> sort` with constructors in the body: an inductive family.
 *
 * Four kinds of constant go into Δ: the type former under `$Name` (written `Name_ℓ<params, indices>`,
 * or bare `Name` when the family has neither), each constructor under `Name.ctor` (called
 * `Name.ctor_ℓ<params>`, fields beside it), each member under `Name.member`, and the recursor under `Name.rec`, which
 * is called as a member, `x.rec<motive, methods…>`.
 */
export interface InductiveBlock extends Span {
  kind: 'inductive';
  name: string;
  levels: string[];
  /** Telescope of parameters (empty for Nat; one entry for List and Vec). Not indices. */
  params: Param[];
  /** Everything the head wrote after its colon, e.g. `$Nat -> Type_u`. */
  typing: Type;
  /** The indices, under the names the recursor binds them with (one for Vec). */
  indices: Param[];
  /** The sort the family lands in, e.g. `Type_u`. */
  sort: Type;
  ctors: { name: string; type: Type }[];
  /** The recursor as it went into Δ, for a reader who wants its type. */
  recursor: Definition;
  children: Block[];
}

export type Block =
  | LineBlock
  | HeadingBlock
  | QuoteBlock
  | ListBlock
  | TermBlock
  | DefnBlock
  | InductiveBlock;

export interface Document {
  blocks: Block[];
}
