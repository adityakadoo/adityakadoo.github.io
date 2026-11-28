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
import { check } from './check';
import { E, ScrollError } from './errors';
import { INDENT, splitLines, type Line } from './lines';
import {
  elaborateInductive,
  freeVars,
  isKind,
  parseTerm,
  parseTypeAt,
  piTelescope,
  reachable,
  type CtorLine,
  type Delta,
  type Definition,
  type Param,
  type Type,
} from './term';
import { columnOf, isSortName, tokenize, type Token } from './tokens';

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

      // `$Name :` is an inductive. A bare `$Name` in prose is only a mention.
      if (words[0]?.kind === 'ind') {
        const head = this.indHeadShape(words, scope);
        if (head.typingAt !== undefined || head.hasLevels || head.hasParams || indented) {
          flush();
          out.push(this.inductive(depth, line, words, indented ? below : undefined, scope, head));
          continue;
        }
      }

      // `@Name :` / `@Name<u> :` is a definition. A bare `@Name` is only a sentence naming
      // a constant. An `@Name` with levels or a body but no `: type` is a missing typing.
      if (words[0]?.kind === 'const') {
        const head = this.defnHeadShape(words);
        if (head.typingAt !== undefined || head.hasLevels || indented) {
          flush();
          out.push(this.defn(depth, line, words, indented ? below : undefined, scope, head));
          continue;
        }
      }

      const split = this.termLine(words, scope);
      if (split !== undefined) {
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
        out.push(this.term(words, split, scope, line.no));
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
   * Where a definition head's levels end and whether a `: type` follows.
   *
   * Used both to recognise a definition and to parse it: levels are optional; typing is not.
   */
  private defnHeadShape(words: Token[]): {
    levels: string[];
    afterLevels: number;
    typingAt: number | undefined;
    hasLevels: boolean;
  } {
    const { levels, next: afterLevels } = this.defnLevels(words, 1);
    const typingAt = words[afterLevels]?.kind === 'colon' ? afterLevels : undefined;
    return { levels, afterLevels, typingAt, hasLevels: levels.length > 0 || words[1]?.kind === 'lt' };
  }

  /**
   * A definition: the head already tokenised, and a body starting at `below` if it has one.
   *
   * The body is parsed in the scope the head stands in, *without* the constant itself, which
   * is what keeps a definition from being recursive. At most one term line in it is the
   * right-hand side.
   *
   * Typing is required on the head. A declared type and a term line make a descriptive
   * definition; a declared type and no term line make an axiom; `: Type<0>` declares a base
   * type. A definition whose term does not have the type it declared stays in scope but is
   * marked faulty, since a call to it has gone wrong in a way worth saying out loud.
   */
  private defn(
    depth: number,
    head: Line,
    words: Token[],
    below: Line | undefined,
    scope: Scope,
    shape?: ReturnType<Parser['defnHeadShape']>,
  ): Block {
    const name = words[0].value;
    // Prop, Type and Sort are reserved sort keywords; nothing may reuse those spellings.
    if (isSortName(name)) {
      throw new ScrollError(
        E.RESERVED_NAME,
        `"@${name}" is a predefined sort, so it cannot be defined`,
        head.no,
        columnOf(words[0]),
        words[0].end + 1,
        'Choose another name, or use the sort as Prop / Type<ℓ> / Sort<ℓ> in a type',
      );
    }
    const { levels, afterLevels, typingAt } = shape ?? this.defnHeadShape(words);
    if (typingAt === undefined) {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `"@${name}" needs a type on its head`,
        head.no,
        columnOf(words[0]),
        words[0].end + 1,
        'Write it as "@Name : Type<0>", or "@Name<u> : …" with universe parameters',
      );
    }
    const children = below ? this.body(depth, below, scope) : [];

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
    const line = terms[0];
    // The head is read after the body, late enough to see the type variables the term line
    // opened. A descriptive definition already takes its params from its term line and
    // declares the type of its body rather than of itself, so the head was already about
    // what is written below it; this is the same dependency, carried one step further.
    const declared = this.declaredType(words, typingAt, scope, line);

    // The definition declares the type of its body, so the line's term is checked against
    // it rather than against a signature built from the params. One level is like another:
    // `@Nat : Type<0>` with no term line is a type, and `@List : Type<0> -> Type<0>` with
    // one is an operator, checked the way a term definition is.
    if (line) {
      line.expect = declared;
      reachable(declared, scope, line.delta);
    }
    // Checked here, before the name is in scope, because what it decides is whether
    // anything after this may call the name at all. The block renders its own reason; this
    // is only the flag that stops the constant being spent elsewhere.
    const faulty = line && !check(line.params, line.term, line.delta, declared).ok;
    scope.set(name, {
      type: declared,
      params: line?.params ?? [],
      levels,
      body: line?.term,
      faulty: faulty ? true : undefined,
    });

    return {
      kind: 'defn',
      name,
      levels,
      declared,
      params: line?.params ?? [],
      children,
      body: line?.term,
      line: head.no,
      endLine: below ? this.end : head.no,
    };
  }

  /**
   * Where an inductive head's levels / params end and whether a `: typing` follows.
   *
   * `$Nat : Type<0>`, `$List (A : Type<0>) : Type<0>`, `$Eq<u> (A : Sort<u>) (a : A) : A -> Prop`.
   * Parameters are one or more parenthesised groups; the typing after the colon is the
   * indices as a Π telescope, ending in the family's sort.
   */
  private indHeadShape(words: Token[], scope: Scope): {
    levels: string[];
    afterLevels: number;
    params: Param[];
    /** The scope with the params in it, which is what the typing and the body are read in. */
    local: Scope;
    /** The params that stand for types, with their kinds. */
    types: Map<string, Type>;
    afterParams: number;
    typingAt: number | undefined;
    hasLevels: boolean;
    hasParams: boolean;
  } {
    const { levels, next: afterLevels } = this.defnLevels(words, 1);
    const { params, local, types, next: afterParams } = this.indParams(words, afterLevels, scope);
    const typingAt = words[afterParams]?.kind === 'colon' ? afterParams : undefined;
    return {
      levels,
      afterLevels,
      params,
      local,
      types,
      afterParams,
      typingAt,
      hasLevels: levels.length > 0 || words[1]?.kind === 'lt',
      hasParams: params.length > 0 || words[afterLevels]?.kind === 'open',
    };
  }

  /**
   * Optional `(x : T, …)` parameter groups on an inductive head, as many as are written.
   *
   * Each type is read in the enclosing scope with the params before it added, so a later
   * param may mention an earlier one, as `(a : A)` does after `(A : Sort<u>)`.
   */
  private indParams(
    words: Token[],
    start: number,
    scope: Scope,
  ): { params: Param[]; local: Scope; types: Map<string, Type>; next: number } {
    const params: Param[] = [];
    const types = new Map<string, Type>();
    const local: Scope = new Map(scope);
    let i = start;
    while (words[i]?.kind === 'open') i = this.indParamGroup(words, i, params, local, types);
    return { params, local, types, next: i };
  }

  /** One `(x : T, …)` group of an inductive head, the index past its `)`. */
  private indParamGroup(
    words: Token[],
    start: number,
    params: Param[],
    local: Scope,
    types: Map<string, Type>,
  ): number {
    const open = words[start];
    let i = start + 1;
    if (words[i]?.kind === 'close') {
      throw new ScrollError(
        E.BAD_DEFINITION,
        'Empty parameter brackets on an inductive',
        open.line,
        columnOf(open),
        open.end + 1,
        'Write parameters as "$List (A : Type<0>) : Type<0>", or omit the brackets',
      );
    }
    for (;;) {
      const name = words[i];
      const colon = words[i + 1];
      if (name?.kind !== 'iden' || colon?.kind !== 'colon') {
        throw new ScrollError(
          E.BAD_DEFINITION,
          'An inductive parameter is a name and the type written for it',
          (name ?? colon ?? open).line,
          columnOf(name ?? colon ?? open),
          (name ?? colon ?? open).end + 1,
          'Write them as "$List (A : Type<0>) : Type<0>"',
        );
      }
      const { type, next } = parseTypeAt(words, i + 2, colon, local, types);
      if (params.some((p) => p.name === name.value)) {
        throw new ScrollError(
          E.DUPLICATE_PARAM,
          `"${name.value}" is given as a parameter twice`,
          name.line,
          columnOf(name),
          name.end + 1,
        );
      }
      params.push({ name: name.value, type });
      if (isKind(type)) types.set(name.value, type);
      local.set(name.value, { type, params: [], levels: [] });
      i = next;
      if (words[i]?.kind === 'comma') {
        i++;
        continue;
      }
      if (words[i]?.kind !== 'close') {
        throw new ScrollError(
          E.BAD_DEFINITION,
          'An opening "(" with no closing ")" on the inductive head',
          open.line,
          columnOf(open),
          open.end + 1,
        );
      }
      return i + 1;
    }
  }

  /**
   * `$Name … : sort` with constructors in the body.
   *
   * Registers a provisional type former so constructor types may mention the family, then
   * elaborates constructors and the recursor `@Name` into Δ.
   */
  private inductive(
    depth: number,
    head: Line,
    words: Token[],
    below: Line | undefined,
    scope: Scope,
    shape?: ReturnType<Parser['indHeadShape']>,
  ): Block {
    const name = words[0].value;
    if (isSortName(name)) {
      throw new ScrollError(
        E.RESERVED_NAME,
        `"$${name}" is a predefined sort, so it cannot be defined`,
        head.no,
        columnOf(words[0]),
        words[0].end + 1,
        'Choose another name, or use the sort as Prop / Type<ℓ> / Sort<ℓ> in a type',
      );
    }
    const { levels, params, local, types, typingAt } = shape ?? this.indHeadShape(words, scope);
    if (typingAt === undefined) {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `"$${name}" needs a sort on its head`,
        head.no,
        columnOf(words[0]),
        words[0].end + 1,
        'Write it as "$Nat : Type<0>", "$List (A : Type<0>) : Type<0>", or with indices "$Vec<u> (A : Type<u>) : $Nat -> Type<u>"',
      );
    }

    // The typing is everything after the `:`: the indices, then the sort they land in. It is
    // read with the params in scope, since an index type may mention one.
    const colon = words[typingAt];
    const { type: typing, next: typingNext } = parseTypeAt(words, typingAt + 1, colon, local, types);
    const rest = words[typingNext];
    if (rest) {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `"${rest.value}" after the typing of "$${name}", where the head ends`,
        rest.line,
        columnOf(rest),
        rest.end + 1,
        'An inductive head is the name, optional levels and parameters, and its indices and sort',
      );
    }
    const typingCheck = check(params, typing, reachable(typing, scope), 'type');
    if (!typingCheck.ok) {
      const at = words[typingAt + 1] ?? colon;
      throw new ScrollError(
        E.BAD_TYPE,
        `the typing of "$${name}" is not a type: ${typingCheck.fault.message}`,
        at.line,
        columnOf(at),
        (words[typingNext - 1] ?? at).end + 1,
        'Write a universe, as in "Type<0>" or "Sort<u>", with any indices in front of it as arrows',
      );
    }

    // The former goes in first, so the constructor lines can write `$Vec<u>(A, n)` / `Nat`.
    scope.set(`$${name}`, { type: piTelescope(params, typing), params: [], levels: [...levels] });

    // Constructor types are read with the params in scope as constants of their types.
    const bodyScope: Scope = new Map(scope);
    for (const p of params) bodyScope.set(p.name, { type: p.type, params: [], levels: [] });

    const children = below ? this.body(depth, below, bodyScope) : [];

    // Collect `@Name.ctor : type` axioms from the body (direct children only).
    const ctors: CtorLine[] = [];
    for (const b of children) {
      if (b.kind !== 'defn') continue;
      if (b.body !== undefined || b.params.length > 0) {
        throw new ScrollError(
          E.BAD_DEFINITION,
          `"@${b.name}" is a constructor, so it cannot have a term line`,
          b.line,
          1,
          2,
          'Write only the typing, as in "@Nat.zero : $Nat"',
        );
      }
      if (b.levels.length > 0) {
        throw new ScrollError(
          E.BAD_DEFINITION,
          `Constructors share the inductive's universe levels; "@${b.name}" must not declare its own`,
          b.line,
          1,
          2,
        );
      }
      const prefix = `${name}.`;
      if (!b.name.startsWith(prefix) || b.name.length <= prefix.length || b.name.includes('.', prefix.length)) {
        throw new ScrollError(
          E.BAD_DEFINITION,
          `"@${b.name}" is not a constructor of "$${name}"`,
          b.line,
          1,
          2,
          `Spell it as "@${name}.ctorName : …"`,
        );
      }
      if (ctors.some((c) => c.name === b.name)) {
        throw new ScrollError(
          E.BAD_DEFINITION,
          `"@${b.name}" is declared twice`,
          b.line,
          1,
          2,
          'Give each constructor its own name',
        );
      }
      ctors.push({ name: b.name, type: b.declared, line: b.line });
    }

    if (ctors.length === 0) {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `"$${name}" has no constructors`,
        head.no,
        columnOf(words[0]),
        words[0].end + 1,
        `Add at least one, as in "@${name}.zero : $${name}"`,
      );
    }

    // What the body defined stayed in the body's own copy of the scope, so the constructors
    // as the elaborator built them are what goes in, next to the former and the recursor.
    const elaborated = elaborateInductive({
      name,
      levels,
      params,
      typing,
      ctors,
      line: head.no,
      sortOf: (ctx, type) => {
        const r = check(ctx, type, reachable(type, bodyScope), 'type');
        return r.ok && r.deriv.type.t === 'sort' ? r.deriv.type.level : undefined;
      },
    });
    scope.set(`$${name}`, elaborated.former);
    for (const c of elaborated.ctors) scope.set(c.name, c.def);
    scope.set(name, elaborated.recursor);

    return {
      kind: 'inductive',
      name,
      levels,
      params,
      typing,
      indices: elaborated.indices,
      sort: { t: 'sort', level: elaborated.sort },
      ctors: ctors.map(({ name: n, type }) => ({ name: n, type })),
      recursor: elaborated.recursor,
      children,
      line: head.no,
      endLine: below ? this.end : head.no,
    };
  }

  /**
   * Level parameters on a definition head: each must be an identifier.
   * `<>` is rejected; omit the brackets when there are none.
   */
  private defnLevels(words: Token[], start: number): { levels: string[]; next: number } {
    if (words[start]?.kind !== 'lt') return { levels: [], next: start };
    const open = words[start];
    let i = start + 1;
    if (words[i]?.kind === 'gt') {
      throw new ScrollError(
        E.BAD_DEFINITION,
        'Empty universe level brackets on a definition',
        open.line,
        columnOf(open),
        open.end + 1,
        'Write level parameter names, as in "@id<u> : …", or omit the brackets',
      );
    }
    const levels: string[] = [];
    for (;;) {
      const tok = words[i];
      if (tok?.kind !== 'iden') {
        throw new ScrollError(
          E.BAD_DEFINITION,
          'A definition\'s universe levels must be parameter names',
          (tok ?? open).line,
          columnOf(tok ?? open),
          (tok ?? open).end + 1,
          'Write them as "@id<u, v> : …"',
        );
      }
      if (levels.includes(tok.value)) {
        throw new ScrollError(
          E.DUPLICATE_PARAM,
          `"${tok.value}" is given as a universe level twice`,
          tok.line,
          columnOf(tok),
          tok.end + 1,
        );
      }
      levels.push(tok.value);
      i++;
      if (words[i]?.kind === 'comma') {
        i++;
        continue;
      }
      if (words[i]?.kind !== 'gt') {
        throw new ScrollError(
          E.BAD_DEFINITION,
          'An opening "<" with no closing ">" on the definition head',
          open.line,
          columnOf(open),
          open.end + 1,
        );
      }
      return { levels, next: i + 1 };
    }
  }

  /** The `: type` of a definition head, which has to be the whole rest of the line. */
  private declaredType(
    words: Token[],
    colonAt: number,
    scope: Scope,
    line?: Extract<Block, { kind: 'term' }>,
  ): Type {
    const colon = words[colonAt];
    const { type, next } = parseTypeAt(words, colonAt + 1, colon, scope, line?.types);
    const rest = words[next];
    if (rest) {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `"${rest.value}" after the type of "@${words[0].value}", where the head ends`,
        rest.line,
        columnOf(rest),
        rest.end + 1,
        'A definition head is the name, optional levels, and its type; everything else goes in the body below it',
      );
    }
    // A declared type has to be a type: what it has has to be a sort, so that a name given
    // it stands somewhere on the ladder.
    const sort = check(line?.params ?? [], type, reachable(type, scope), 'type');
    if (!sort.ok) {
      const at = words[colonAt + 1] ?? colon;
      throw new ScrollError(
        E.BAD_TYPE,
        `the type of "@${words[0].value}" is not one: ${sort.fault.message}`,
        at.line,
        columnOf(at),
        (words[next - 1] ?? at).end + 1,
        'A type is a declared name, an arrow, a "&" over a type or a term, Prop, Type<ℓ>, or Sort<ℓ>',
      );
    }
    return type;
  }

  /**
   * Where the `=` is, if this line is a term line at all.
   *
   * A line opening with `=` is one with no params. Otherwise it has to open with `iden :`,
   * and the params have to parse all the way to an `=`.
   *
   * Only a failure that leaves the line looking like prose is swallowed: a type that will
   * not parse, or a name nothing declared as one. A word followed by a colon is far too
   * ordinary a thing to write — `Note: 2 + 2 = 4` is a sentence — for that to be an error.
   * The cost is that a term line with a misspelt type renders as a sentence, which is at
   * least visible. Anything else means the shape did match and the content is wrong, so the
   * error stands rather than quietly turning a term into prose.
   */
  private termLine(words: Token[], scope: Scope): number | undefined {
    if (words[0]?.kind === 'eq') return 0;
    if (words[0]?.kind !== 'iden' || words[1]?.kind !== 'colon') return undefined;
    try {
      return this.params(words, scope).at;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === E.BAD_TYPE || code === E.UNKNOWN_TYPE) return undefined;
      throw e;
    }
  }

  /**
   * `iden : type` pairs up to the `=`, with the index of that `=`.
   *
   * A param annotated with a universe opens a **type** variable rather than typing a term
   * one, which is how a term line says what it is polymorphic in. It is in scope for the
   * params after it and for the term, so `X : Type<0>, x : X = x` reads left to right like
   * everything else.
   */
  private params(
    words: Token[],
    scope: Scope,
  ): { params: Param[]; types: Map<string, Type>; terms: Set<string>; at: number } {
    const params: Param[] = [];
    const types = new Map<string, Type>();
    // The params over terms, which a later param's type may be indexed by (`xs : $Vec<0>(Nat, n)`).
    const terms = new Set<string>();
    let i = 0;
    for (;;) {
      const name = words[i];
      const colon = words[i + 1];
      if (name?.kind !== 'iden' || colon?.kind !== 'colon') {
        throw new ScrollError(
          E.BAD_TYPE,
          'A param is a name and the type written for it',
          (name ?? colon ?? words[0]).line,
          columnOf(name ?? colon ?? words[0]),
          (name ?? colon ?? words[0]).end + 1,
          'Write them as "f : Nat -> Nat, x : Nat = f x"',
        );
      }
      const { type, next } = parseTypeAt(words, i + 2, colon, scope, types, terms);
      if (params.some((p) => p.name === name.value)) {
        throw new ScrollError(
          E.DUPLICATE_PARAM,
          `"${name.value}" is given a type twice on this line`,
          name.line,
          columnOf(name),
          name.end + 1,
        );
      }
      params.push({ name: name.value, type });
      if (isKind(type)) types.set(name.value, type);
      else terms.add(name.value);
      i = next;
      if (words[i]?.kind === 'comma') {
        i++;
        continue;
      }
      if (words[i]?.kind !== 'eq') {
        throw new ScrollError(
          E.BAD_TYPE,
          'A term line ends its params with an "="',
          (words[i] ?? name).line,
          columnOf(words[i] ?? name),
          (words[i] ?? name).end + 1,
          'Write them as "f : Nat -> Nat, x : Nat = f x"',
        );
      }
      return { params, types, terms, at: i };
    }
  }

  /** A term line, `at` being the index of its `=`. */
  private term(words: Token[], at: number, scope: Scope, no: number): Block {
    const read = at === 0 ? undefined : this.params(words, scope);
    const params = read?.params ?? [];
    const term = parseTerm(words.slice(at + 1), words[at], scope, read?.types, read?.terms);

    // Nothing is inferred, so a free variable with no param to type it has no type at all.
    // A declared type is written as a bare name too, and that name is not free: the
    // definition is what gives it a type, exactly as a param would.
    for (const free of freeVars(term)) {
      if (params.some((p) => p.name === free) || scope.has(free)) continue;
      throw new ScrollError(
        E.FREE_VARIABLE,
        `"${free}" is free in this term and nothing on the line gives it a type`,
        no,
        columnOf(words[at]),
        words[at].end + 1,
        `Write its type in front of the "=", as in "${free} : Nat, ... = ..."`,
      );
    }

    // What the params' types reach is needed too: converting against one may unfold or ι-reduce.
    const delta: Delta = {};
    for (const p of params) reachable(p.type, scope, delta);
    reachable(term, scope, delta);

    return {
      kind: 'term',
      term,
      params,
      types: read?.types ?? new Map(),
      delta,
      line: no,
      endLine: no,
    };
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
      (words[0]?.kind === 'const' || words[0]?.kind === 'ind') &&
      (words.length === 1 ||
        words[1].kind === 'colon' ||
        words[1].kind === 'lt' ||
        words[1].kind === 'open');
    if (!shaped) return;
    const sigil = words[0].kind === 'ind' ? '$' : '@';
    throw new ScrollError(
      E.BAD_DEFINITION,
      `A blank line between "${sigil}${words[0].value}" and the body below it, which leaves the definition with nothing in it`,
      quote.no - 1,
      1,
      2,
      'A definition is its head and its body together, so take the blank line out',
    );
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
