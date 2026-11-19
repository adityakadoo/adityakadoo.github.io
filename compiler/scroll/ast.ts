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
import type { Delta, Term } from './term';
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

/** A line opening with `=`: a lambda term, and the start of a derivation. */
export interface TermBlock extends Span {
  kind: 'term';
  term: Term;
  /** The constants the term can reach, so the page can go on reducing it. */
  delta: Delta;
}

/**
 * `@Name(x, y)` owning a body: a descriptive definition.
 *
 * The body is an ordinary section, so it holds the prose describing the constant. Exactly
 * one term line in it is the right-hand side; a body with none describes a constant that
 * nothing defines, which never reaches Δ and so cannot be called.
 */
export interface DefnBlock extends Span {
  kind: 'defn';
  name: string;
  params: string[];
  children: Block[];
  /** The right-hand side, when the body held a term line. */
  body?: Term;
  /** What the right-hand side can reach, which is what a call to this constant inherits. */
  delta: Delta;
}

export type Block = LineBlock | HeadingBlock | QuoteBlock | ListBlock | TermBlock | DefnBlock;

export interface Document {
  blocks: Block[];
}
