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
 * `@Name(params)` owning a body, which is what puts a constant in scope.
 *
 * Every node keeps the tokens it was written with, so the renderer can reproduce a line
 * exactly, spacing included.
 */
import type { Delta, Kinds, Param, Term, Type } from './term';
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
  types: Kinds;
  /** The type the definition this line defines declared for itself, if it is in one. */
  expect?: Type;
  /** The constants the term can reach, so the page can check and reduce it. */
  delta: Delta;
}

/**
 * `@Name<u…> : type`, with or without a body: a definition.
 *
 * With a body holding a term line it is **descriptive** — the line says what the constant
 * is, and its params are what a call has to supply. With no term line it is **axiomatic**:
 * the type is all that is said, the constant never unfolds, and being param-less it is
 * nullary. With no type at all it is ill-formed and never reaches Δ.
 *
 * `@Nat : Type<0>` is the third case, declaring a base type rather than a term.
 * Universe polymorphism is written with explicit level parameters on the head.
 */
export interface DefnBlock extends Span {
  kind: 'defn';
  name: string;
  /** Universe level parameter names from the head; empty when none. */
  levels: string[];
  /** Absent when the head carried no type, which is what keeps it out of Δ. */
  declared?: Type;
  /** From the term line in the body; empty for an axiom. */
  params: Param[];
  children: Block[];
  /** The right-hand side, when the body held a term line. */
  body?: Term;
}

export type Block = LineBlock | HeadingBlock | QuoteBlock | ListBlock | TermBlock | DefnBlock;

export interface Document {
  blocks: Block[];
}
