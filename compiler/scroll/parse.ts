/**
 * The parser: lines in, a tree of blocks out.
 *
 * Two things make structure, and neither is a character in the line:
 *
 *   indentation   two spaces deeper is a body, belonging to the line above it
 *   a blank line  ends the run of lines it follows
 *
 * A **run** is the lines standing together at one indentation, with no blank line between
 * them. Each line of a run may own a body. What the run becomes depends only on how many
 * lines are in it:
 *
 *   one line, no body    a paragraph
 *   one line, a body     a heading, the body being its section
 *   two or more lines    a list, each line an item and its body nested inside it
 *
 * So a heading is a list of one, and the way to write one is to leave a blank line around
 * it. An indented line with no line above it to own it is a quote instead.
 *
 * A line opening with `=` is none of that. It is a term rather than prose, so it joins no
 * run, owns no body, and ends whichever run it lands in.
 *
 * The shape is the usual recursive descent on indentation: `blocks(depth)` reads runs until
 * it meets a line shallower than `depth` and returns, leaving that line for its caller. The
 * blank lines before such a line are deliberately left unconsumed, so that the run they end
 * really does end — a body may span a blank line only when more of the body follows it.
 */
import type { Block, Document, ListItem } from './ast';
import { E, ScrollError } from './errors';
import { INDENT, splitLines, type Line } from './lines';
import { parseTerm } from './term';
import { tokenize } from './tokens';

class Parser {
  /** Index into `lines` of the next line to read. */
  private i = 0;
  /** Number of the last non-blank line consumed, which is where the node reaching it ends. */
  private end = 0;

  constructor(private readonly lines: Line[]) {}

  parse(): Document {
    return { blocks: this.blocks(0) };
  }

  /** Runs at `depth`, until a line shallower than `depth` or the end of the file. */
  private blocks(depth: number): Block[] {
    const out: Block[] = [];
    for (;;) {
      const at = this.afterBlanks();
      const line = this.lines[at];
      if (!line) break;
      this.checkIndent(line);
      if (line.spaces < depth) break;
      // There is more at this depth, so the blank lines in between were separators.
      this.i = at;
      out.push(...this.run(depth));
    }
    return out;
  }

  /** One run of lines at `depth`, ending at a blank line, a dedent or the end of the file. */
  private run(depth: number): Block[] {
    const out: Block[] = [];
    let items: ListItem[] = [];

    const flush = () => {
      if (items.length === 0) return;
      if (items.length > 1) {
        out.push({
          kind: 'list',
          items,
          line: items[0].line,
          endLine: items[items.length - 1].endLine,
        });
      } else {
        const [only] = items;
        const { words, children, line, endLine } = only;
        out.push(
          children.length > 0
            ? { kind: 'heading', words, children, line, endLine }
            : { kind: 'line', words, line, endLine },
        );
      }
      items = [];
    };

    for (;;) {
      const line = this.lines[this.i];
      if (!line || line.blank) break;
      this.checkIndent(line);
      if (line.spaces < depth) break;

      if (line.spaces > depth) {
        // Indented, with nothing above it at this depth to own it: a quote of its own.
        flush();
        out.push({ kind: 'quote', children: this.body(depth, line), line: line.no, endLine: this.end });
        continue;
      }

      const words = tokenize(line.text, line.no, line.spaces);
      this.take(line);
      const below = this.lines[this.i];
      const indented = below && !below.blank && below.spaces > depth;

      if (words[0]?.kind === 'eq') {
        // A term is not prose: it joins no run, and it ends with its line.
        flush();
        if (indented) {
          throw new ScrollError(
            E.UNEXPECTED_INDENT,
            'Unexpected indent: a term ends with its line, so it cannot own a body',
            below.no,
            1,
            below.spaces + 1,
          );
        }
        out.push({
          kind: 'term',
          term: parseTerm(words.slice(1), words[0]),
          line: line.no,
          endLine: line.no,
        });
        continue;
      }

      const children = indented ? this.body(depth, below) : [];
      items.push({
        words,
        children,
        line: line.no,
        endLine: children.length > 0 ? this.end : line.no,
      });
    }

    flush();
    return out;
  }

  /** The body one level below `depth`, starting at `first`. */
  private body(depth: number, first: Line): Block[] {
    // Before asking how deep it is, check that it is a depth at all: three spaces is an odd
    // indent, which is a better thing to be told than that it jumped one and a half levels.
    this.checkIndent(first);
    if (first.spaces > depth + INDENT) {
      throw new ScrollError(
        E.UNEXPECTED_INDENT,
        `Indented ${(first.spaces - depth) / INDENT} levels at once, so there is no line for this to be the body of`,
        first.no,
        1,
        first.spaces + 1,
        `Indent by ${INDENT} spaces at a time`,
      );
    }
    return this.blocks(depth + INDENT);
  }

  private take(line: Line) {
    this.i++;
    this.end = line.no;
  }

  /** Index of the next non-blank line, without consuming anything. */
  private afterBlanks(): number {
    let at = this.i;
    while (at < this.lines.length && this.lines[at].blank) at++;
    return at;
  }

  private checkIndent(line: Line) {
    if (line.hasTab) {
      throw new ScrollError(
        E.TAB,
        'Tab in the indentation, where only spaces can be counted',
        line.no,
        1,
        line.text.length - line.text.trimStart().length + 1,
        `Indent with ${INDENT} spaces per level`,
      );
    }
    if (line.spaces % INDENT !== 0) {
      throw new ScrollError(
        E.ODD_INDENT,
        `Indented ${line.spaces} spaces, which is not a whole number of levels`,
        line.no,
        1,
        line.spaces + 1,
        `Indent by ${INDENT} spaces at a time`,
      );
    }
  }
}

export function parseScroll(source: string): Document {
  return new Parser(splitLines(source)).parse();
}
