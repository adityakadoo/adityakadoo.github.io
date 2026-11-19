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
 * The fifth is `term`, a line opening with `=`. It is not prose and takes no part in any of
 * that: it stands alone, owns no body, and ends whatever run it lands in.
 *
 * Every node keeps the tokens it was written with, so the renderer can reproduce a line
 * exactly, spacing included.
 */
import type { Term } from './term';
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
}

export type Block = LineBlock | HeadingBlock | QuoteBlock | ListBlock | TermBlock;

export interface Document {
  blocks: Block[];
}
