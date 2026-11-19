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
import { parseTerm, reachable, type Definition, type Delta } from './term';
import { columnOf, tokenize, type Token } from './tokens';

/**
 * The constants in scope while parsing, which is a plain map because scope here is simple:
 * a definition is visible to everything after it in its own scope and to everything nested
 * inside those, and to nothing else. Entering a body copies the map, so what a body defines
 * stays in the body; and a definition is added only once its own body is parsed, so nothing
 * is recursive.
 */
type Scope = Map<string, Definition>;

class Parser {
  /** Index into `lines` of the next line to read. */
  private i = 0;
  /** Number of the last non-blank line consumed, which is where the node reaching it ends. */
  private end = 0;

  constructor(private readonly lines: Line[]) {}

  parse(): Document {
    return { blocks: this.blocks(0, new Map()) };
  }

  /** Runs at `depth`, until a line shallower than `depth` or the end of the file. */
  private blocks(depth: number, scope: Scope): Block[] {
    const out: Block[] = [];
    for (;;) {
      const at = this.afterBlanks();
      const line = this.lines[at];
      if (!line) break;
      this.checkIndent(line);
      if (line.spaces < depth) break;
      // There is more at this depth, so the blank lines in between were separators.
      this.i = at;
      out.push(...this.run(depth, scope));
    }
    return out;
  }

  /** One run of lines at `depth`, ending at a blank line, a dedent or the end of the file. */
  private run(depth: number, scope: Scope): Block[] {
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
        this.notAnOrphanedHead(depth, line);
        flush();
        out.push({
          kind: 'quote',
          children: this.body(depth, line, scope),
          line: line.no,
          endLine: this.end,
        });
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
        const term = parseTerm(words.slice(1), words[0], scope);
        out.push({ kind: 'term', term, delta: reachable(term, scope), line: line.no, endLine: line.no });
        continue;
      }

      if (indented && words[0]?.kind === 'const' && words[1]?.kind === 'open') {
        // `@Name(...)` with a body below it: a definition, not a mention of one.
        flush();
        out.push(this.defn(depth, line, words, below, scope));
        continue;
      }

      const children = indented ? this.body(depth, below, scope) : [];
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

  /**
   * A definition: the head `@Name(x, y)` already tokenised, and a body starting at `below`.
   *
   * The body is parsed in the scope the head stands in, without the constant itself, which
   * is what keeps a definition from being recursive. Exactly one term line in it is the
   * right-hand side. A body with none still parses, and still reads as a description, but
   * there is nothing for a call to unfold to, so the name never enters the scope.
   */
  private defn(depth: number, head: Line, words: Token[], below: Line, scope: Scope): Block {
    const { name, params } = this.head(words);
    const children = this.body(depth, below, scope);

    const terms = children.filter((b): b is Extract<Block, { kind: 'term' }> => b.kind === 'term');
    if (terms.length > 1) {
      throw new ScrollError(
        E.TOO_MANY_TERMS,
        `"@${name}" is defined by ${terms.length} terms, so which one defines it is unclear`,
        terms[1].line,
        1,
        2,
        'Leave one term line in the body and move the others out, or into a quote inside it',
      );
    }

    const body = terms[0]?.term;
    const delta = body ? reachable(body, scope) : {};
    if (body) scope.set(name, { params, body });
    return { kind: 'defn', name, params, children, body, delta, line: head.no, endLine: this.end };
  }

  /**
   * That the quote about to start is not a definition's body that drifted away from its head.
   *
   * A definition is its head and its body, with nothing between them, so a blank line makes
   * the head an ordinary mention of the name and the body an unrelated quote. That reads
   * almost right and means something quite different, which is worth saying out loud.
   */
  private notAnOrphanedHead(depth: number, quote: Line) {
    let at = this.i - 1;
    while (at >= 0 && this.lines[at].blank) at--;
    const above = this.lines[at];
    if (!above || above.spaces !== depth) return;
    const words = tokenize(above.text, above.no, above.spaces);
    const shaped =
      words[0]?.kind === 'const' &&
      words[1]?.kind === 'open' &&
      words[1].start === words[0].end &&
      words[words.length - 1].kind === 'close';
    if (!shaped) return;
    throw new ScrollError(
      E.BAD_DEFINITION,
      `A blank line between "@${words[0].value}" and the body below it, which leaves the definition with nothing in it`,
      quote.no - 1,
      1,
      2,
      'A definition is its head and its body together, so take the blank line out',
    );
  }

  /** `@Name` and a bracketed list of parameter names, and nothing else on the line. */
  private head(words: Token[]): { name: string; params: string[] } {
    const [at, open] = words;
    const params: string[] = [];
    const bad = (t: Token, what: string) => {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `A definition head is a name and the names it takes, and ${what}`,
        t.line,
        columnOf(t),
        t.end + 1,
        `Write it as "@${at.value}(x, y)", or "@${at.value}()" if it takes nothing`,
      );
    };
    if (open.start !== at.end) bad(open, 'the brackets have to touch the name');

    let i = 2;
    if (words[i]?.kind !== 'close') {
      for (;;) {
        const param = words[i];
        if (!param) bad(words[words.length - 1], 'this one is never closed');
        if (param.kind !== 'iden') bad(param, `"${param.value}" is not a name`);
        if (params.includes(param.value)) bad(param, `it takes "${param.value}" twice`);
        params.push(param.value);
        i++;
        if (words[i]?.kind === 'comma') {
          i++;
          continue;
        }
        break;
      }
    }
    if (words[i]?.kind !== 'close') bad(words[i] ?? words[words.length - 1], 'this one is never closed');
    const rest = words[i + 1];
    if (rest) bad(rest, 'nothing else belongs on the line');
    return { name: at.value, params };
  }

  /** The body one level below `depth`, starting at `first`. */
  private body(depth: number, first: Line, scope: Scope): Block[] {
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
    // A copy: what a body defines is the body's, and does not escape it.
    return this.blocks(depth + INDENT, new Map(scope));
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
