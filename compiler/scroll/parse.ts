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
 * Two kinds of line are none of that. A **definition** is `name_levels<params>: type = rhs`,
 * or the same head with a body below it instead of the `=`, and a **term** is `= term`, with
 * no name. Neither joins a run: a term ends with its line and a definition owns its body.
 *
 * The shape is the usual recursive descent on indentation: `blocks(depth)` reads runs until
 * it meets a line shallower than `depth` and returns, leaving that line for its caller. The
 * blank lines before such a line are deliberately left unconsumed, so that the run they end
 * really does end — a body may span a blank line only when more of the body follows it.
 */
import type { Block, Document, ListItem } from './ast';
import { PRELUDE } from './prelude';
import { check } from './check';
import { E, ScrollError } from './errors';
import { INDENT, splitLines, type Line } from './lines';
import {
  DEAD,
  app,
  applyArgs,
  con,
  elaborateInductive,
  freeVars,
  inferableLevels,
  isFormer,
  lamTelescope,
  nameOf,
  parseTerm,
  parseTypeAt,
  peelApps,
  piTelescope,
  reachable,
  registerLevels,
  sameTerm,
  setCallShape,
  substLevels,
  substMany,
  termLevelNames,
  v,
  type CtorLine,
  type Delta,
  type Definition,
  type Level,
  type Param,
  type Type,
} from './term';
import { columnOf, isReserved, isSortName, REC, tokenize, type Token } from './tokens';

/**
 * The constants in scope while parsing, which is a plain map because scope here is simple:
 * a definition is visible to everything after it in its own scope and to everything nested
 * inside those, and to nothing else. Entering a body copies the map, so what a body defines
 * stays in the body; and a definition is added only once its own body is parsed, so nothing
 * is recursive.
 */
type Scope = Map<string, Definition>;

type TermBlock = Extract<Block, { kind: 'term' }>;

/**
 * The definition whose body is being read, which is what gives the lines in that body their
 * meaning. An inductive's body holds its constructors (`= _`) and its members (`= term`); a
 * constant's body is prose and at most one term line, the constant's own.
 */
interface Owner {
  kind: 'ind' | 'closed';
  name: string;
  /** Every universe level the owner has, the ones its params give included. */
  levels: string[];
  /** The ones among `levels` that a call does not write. */
  inferred: string[];
  /** The owner's own params, which everything in its body is under. */
  params: Param[];
  bound: Map<string, Type>;
  /** The names defined so far, short, so none is defined twice. Inductives only. */
  names: Set<string>;
  /** The constructors read so far, with their full names (`Nat.succ`). Inductives only. */
  ctors: CtorLine[];
  /** The members read so far, by full name. Inductives only. */
  members: Map<string, Definition>;
  /** Set on the body of a derived type, which names the constructors it renames. */
  derived?: Derived;
  /**
   * Put the constructors read so far into `scope`, elaborated: the type former, each `I.c`
   * and the recursor. A member's body is read after this, so it can use all three.
   */
  elaborate?: (scope: Scope) => void;
}

/**
 * A derived type: a definition whose type is a sort and whose term is a family applied to its
 * params, as `Subtype<a, b>: Type_u = Sigma<a, b>`. It is elaborated as a family of its own,
 * whose constructors are the family's, under its own name, so `Subtype.sigma` is `Sigma.sigma`.
 */
interface Derived {
  /** The family's name, without the sigil: `Sigma`. */
  family: string;
  /** The family's params, as the derived type gives them. */
  args: Type[];
  /** The family's levels, as the derived type gives them. */
  levels: Level[];
  /** The family's own level names, which `levels` stands for. */
  famLevels: string[];
  /** The family's own param names, which `args` stands for. */
  famParams: string[];
  /** The family's constructors, by full name. */
  ctors: string[];
  /** A constructor the body renames, by its full name in the family, to the name it gets. */
  renames: Map<string, string>;
}

/** A definition's head, found by its shape alone, before anything in it is resolved. */
interface Head {
  nameTok: Token;
  /** Index of the `=` after the type, or -1 when the head stands alone. */
  eqAt: number;
}

/** A head with its params and type read, in scope. */
interface Resolved {
  /** The universe levels the head declares after its name. */
  levels: string[];
  /**
   * The ones it does not declare, which its params' types mention: they are worked out from
   * the args at a call, and so are not written there.
   */
  inferred: string[];
  params: Param[];
  /** Every param in scope, the owner's first. */
  bound: Map<string, Type>;
  type: Type;
  /** Index of the token after the type: the `=`, or past the end. */
  next: number;
}

/** Whether a type ends in a sort, which is what a type former does and a plain value does not. */
function endsInSort(t: Type): boolean {
  while (t.t === 'pi') t = t.to;
  return t.t === 'sort';
}

const isBlank = (rhs: Token[]) => rhs.length === 1 && rhs[0].kind === 'under';

class Parser {
  /** Index into `lines` of the next line to read. */
  private i = 0;
  /** Number of the last non-blank line consumed, which is where the node reaching it ends. */
  private end = 0;
  /** The owner of the body at each indentation, while that body is being read. */
  private readonly owners = new Map<number, Owner>();

  /** `prelude` is the built-in source, which alone may define what is reserved. */
  constructor(
    private readonly lines: Line[],
    private readonly prelude = false,
  ) {}

  parse(): Document {
    return { blocks: this.blocks(0, preludeScope()) };
  }

  /** The scope after the lines have been read, which is what the prelude is for. */
  scope(): Scope {
    const scope: Scope = new Map();
    this.blocks(0, scope);
    return scope;
  }

  /** A name that is a keyword cannot be defined, whatever it would be a definition of. */
  private reserved(name: string, tok: Token, line: number): void {
    if (!isReserved(name)) return;
    const what = isSortName(name)
      ? 'a predefined sort'
      : name === REC
        ? 'the recursor member of every inductive'
        : 'a built-in inductive';
    throw new ScrollError(
      E.RESERVED_NAME,
      `"${name}" is ${what}, so it cannot be defined`,
      line,
      columnOf(tok),
      tok.end + 1,
      isSortName(name) ? 'Choose another name, or use the sort as Prop / Type_ℓ / Sort_ℓ in a type' : 'Choose another name',
    );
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
        this.notAnOrphanedHead(depth, line, scope);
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
      const owner = this.owners.get(depth);

      // Two shorthands in an inductive's body: `name = _` is a constructor whose type is the
      // family itself, and a lone `_` says there are no constructors at all.
      if (owner?.kind === 'ind') {
        const lone = words.length === 1 && words[0].kind === 'under';
        const nullary =
          words.length === 3 && words[0].kind === 'iden' && words[1].kind === 'eq' && isBlank([words[2]]);
        if (lone || nullary) {
          if (owner.derived) {
            throw new ScrollError(
              E.BAD_DEFINITION,
              lone
                ? `"_" is not how a derived type says it has no constructors; its family decides that`
                : `"${words[0].value}" cannot be a constructor of the derived type "${owner.name}"`,
              line.no,
              columnOf(words[0]),
              words[0].end + 1,
              'Rename a constructor with "name = Family.ctor", or write a member with a colon and a term',
            );
          }
          if (indented) {
            throw new ScrollError(
              E.UNEXPECTED_INDENT,
              'Unexpected indent: this line is complete, so it owns no body',
              below.no,
              1,
              below.spaces + 1,
            );
          }
          flush();
          if (nullary) out.push(this.nullaryCtor(owner, scope, line, words));
          continue;
        }
      }

      // In a derived type's body, `name = constructor` (no colon) renames one of the family's.
      if (owner?.derived && words[0]?.kind === 'iden' && words[1]?.kind === 'eq') {
        if (indented) {
          throw new ScrollError(
            E.UNEXPECTED_INDENT,
            'Unexpected indent: a constructor renamed here is complete, so it owns no body',
            below.no,
            1,
            below.spaces + 1,
          );
        }
        flush();
        out.push(this.rename(owner, { nameTok: words[0], eqAt: 1 }, words, scope, line));
        continue;
      }

      // `name<params>: type = rhs` is a definition. A top-level constant's body and a derived
      // type's may hold nested ones; a constructor or member's body is still prose and one term.
      const head = this.defnHead(words);
      if (
        head &&
        head.eqAt >= 0 &&
        owner?.kind === 'closed' &&
        owner.name.includes('.')
      ) {
        throw new ScrollError(
          E.BAD_DEFINITION,
          `A definition inside the body of "${owner.name}", which holds prose and one "= term" line and no definitions`,
          line.no,
          columnOf(head.nameTok),
          head.nameTok.end + 1,
          'Only an inductive\'s body, a derived type\'s, or a constant\'s holds definitions; write this one outside, beside it',
        );
      }
      if (head && (head.eqAt >= 0 || indented)) {
        const soft = head.eqAt < 0;
        if (!soft || this.resolvable(words, scope, owner)) {
          flush();
          out.push(this.defn(depth, line, words, indented ? below : undefined, scope, head, owner));
          continue;
        }
      }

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
        out.push(this.term(words, scope, line.no, owner));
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
   * Whether this line is a definition head, found by its shape alone: an identifier, its
   * `_levels` and its `<params>` if it has any, a colon, and a type, which ends the line or
   * goes on with `= rhs`. Nothing in it is looked up, since the type may name what the params
   * go on to introduce.
   */
  private defnHead(words: Token[]): Head | undefined {
    const nameTok = words[0];
    if (!nameTok || (nameTok.kind !== 'iden' && nameTok.kind !== 'sort')) return undefined;
    try {
      let i = 1;
      let bound = new Map<string, Type>();
      if (words[i]?.kind === 'under' && words[i].start === nameTok.end) {
        // `Prod_u,v`: only names, so a sentence that happens to say `x_1: …` is left alone.
        const read = this.headLevels(words, i);
        if (!read) return undefined;
        i = read.next;
      }
      if (words[i]?.kind === 'lt') {
        // Only a <…> followed by a colon is a head's; a mention of `Vec_0<Nat>` in a sentence is not.
        let depth = 0;
        let close = -1;
        for (let k = i; k < words.length && close < 0; k++) {
          if (words[k].kind === 'lt') depth++;
          else if (words[k].kind === 'gt' && --depth === 0) close = k;
        }
        if (close < 0 || words[close + 1]?.kind !== 'colon') return undefined;
        const read = this.headParams(words, i, undefined, bound);
        i = read.next;
        bound = read.bound;
      }
      if (words[i]?.kind !== 'colon') return undefined;
      const { next } = parseTypeAt(words, i + 1, words[i], undefined, bound);
      if (next < words.length && words[next].kind !== 'eq') return undefined;
      return { nameTok, eqAt: next < words.length ? next : -1 };
    } catch (e) {
      // A head whose <…> is wrong is a head that went wrong, not prose: nothing else has `name<`.
      const code = (e as { code?: string }).code;
      if (code === E.DUPLICATE_PARAM || code === E.BAD_DEFINITION) throw e;
      return undefined;
    }
  }

  /** Whether the head's params and type mean something here, which a prose line's will not. */
  private resolvable(words: Token[], scope: Scope, owner: Owner | undefined): boolean {
    if (words[0].kind !== 'iden') return false;
    try {
      this.resolve(words, scope, owner);
      return true;
    } catch (e) {
      if (e instanceof ScrollError) return false;
      throw e;
    }
  }

  /**
   * `_u,v` after a head's name, from the `_` at `at`: the names of its universe levels, which
   * touch the underscore and are separated by commas, up to the `<` or the colon that ends them.
   * Nothing but names can be in it, and a list that is anything else is no head's.
   */
  private headLevels(words: Token[], at: number): { levels: string[]; next: number } | undefined {
    const levels: string[] = [];
    let i = at + 1;
    for (;;) {
      const tok = words[i];
      if (tok?.kind !== 'iden' || (levels.length === 0 && tok.start !== words[at].end)) return undefined;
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
      if (words[i]?.kind === 'lt' || words[i]?.kind === 'colon') return { levels, next: i };
      return undefined;
    }
  }

  /**
   * `<params>`, from the `<` at `open`: each a name, a colon and a type, and each in scope for
   * the ones after it. Universe levels are not here: they go after the name, as `id_u`.
   */
  private headParams(
    words: Token[],
    open: number,
    scope: Scope | undefined,
    initial: ReadonlyMap<string, Type>,
  ): { params: Param[]; bound: Map<string, Type>; next: number } {
    const openTok = words[open];
    const bound = new Map(initial);
    const params: Param[] = [];
    let i = open + 1;
    if (words[i]?.kind === 'gt') {
      throw new ScrollError(
        E.BAD_DEFINITION,
        'Empty angle brackets on a definition',
        openTok.line,
        columnOf(openTok),
        openTok.end + 1,
        'Write params in them, as in "id_u<A: Sort_u, x: A>: …", or omit the brackets',
      );
    }
    for (;;) {
      const tok = words[i];
      if (tok?.kind !== 'iden' || words[i + 1]?.kind !== 'colon') {
        const at = tok ?? openTok;
        throw new ScrollError(
          E.BAD_DEFINITION,
          'A definition\'s <…> holds params, each a name, a colon and a type',
          at.line,
          columnOf(at),
          at.end + 1,
          'Write them as "id_u<A: Sort_u, x: A>: …"; the universe levels go after the name, with an underscore',
        );
      }
      if (params.some((p) => p.name === tok.value)) {
        throw new ScrollError(
          E.DUPLICATE_PARAM,
          `"${tok.value}" is given a type twice on this line`,
          tok.line,
          columnOf(tok),
          tok.end + 1,
        );
      }
      const { type, next } = parseTypeAt(words, i + 2, words[i + 1], scope, bound);
      params.push({ name: tok.value, type });
      bound.set(tok.value, type);
      i = next;
      if (words[i]?.kind === 'comma') {
        i++;
        continue;
      }
      if (words[i]?.kind !== 'gt') {
        throw new ScrollError(
          E.UNCLOSED_GROUP,
          'An opening "<" with no closing ">" on the definition head',
          openTok.line,
          columnOf(openTok),
          openTok.end + 1,
        );
      }
      return { params, bound, next: i + 1 };
    }
  }

  /**
   * A head, read in scope: its levels and params, and the type after the colon, which has to
   * be a type so that the name given it stands somewhere on the ladder of sorts.
   */
  private resolve(words: Token[], scope: Scope, owner: Owner | undefined): Resolved {
    const initial = owner?.bound ?? new Map<string, Type>();
    let i = 1;
    let read = { levels: [] as string[], params: [] as Param[], bound: new Map(initial) };
    if (words[i]?.kind === 'under') {
      const l = this.headLevels(words, i);
      if (!l) {
        throw new ScrollError(
          E.BAD_DEFINITION,
          'A definition\'s universe levels are names after an underscore, touching its name',
          words[i].line,
          columnOf(words[i]),
          words[i].end + 1,
          'Write them as "id_u,v<…>: …"',
        );
      }
      read = { ...read, levels: l.levels };
      i = l.next;
    }
    if (words[i]?.kind === 'lt') {
      const h = this.headParams(words, i, scope, initial);
      read = { ...read, params: h.params, bound: h.bound };
      i = h.next;
    }
    const colon = words[i];
    const { type, next } = parseTypeAt(words, i + 1, colon, scope, read.bound);
    const rest = words[next];
    if (rest && rest.kind !== 'eq') {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `"${rest.value}" after the type of "${words[0].value}", where only an "=" can follow`,
        rest.line,
        columnOf(rest),
        rest.end + 1,
        'A definition is "name_levels<params>: type = term"',
      );
    }
    const prefix = owner?.kind === 'ind' ? owner.params : [];
    const sort = check([...prefix, ...read.params], type, reachable(type, scope), 'type');
    if (!sort.ok) {
      throw new ScrollError(
        E.BAD_TYPE,
        `the type of "${words[0].value}" is not one: ${sort.fault.message}`,
        colon.line,
        columnOf(words[i + 1] ?? colon),
        (words[next - 1] ?? colon).end + 1,
        'A type is a declared name, an arrow, a binder, Prop, Type_ℓ, or Sort_ℓ',
      );
    }
    // A level is declared after the name, or is mentioned by a param's type, which is where a
    // call reads it from. One that only the type after the colon mentions has nowhere to be
    // read from, so it is to be declared.
    const known = new Set([...(owner?.levels ?? []), ...read.levels]);
    const inParams = read.params.reduce((acc, p) => termLevelNames(p.type, acc), [] as string[]);
    const inferred = inParams.filter((n) => !known.has(n));
    const readable = new Set<string>();
    for (const p of read.params) inferableLevels(p.type, readable);
    const name = words[0].value;
    for (const n of inferred) {
      if (!readable.has(n)) {
        throw new ScrollError(
          E.BAD_DEFINITION,
          `the universe level "${n}" of "${name}" is only inside a max or an imax in its params, which cannot say what it is`,
          words[0].line,
          columnOf(words[0]),
          words[0].end + 1,
          `Declare it after the name, as in "${name}_${n}"`,
        );
      }
    }
    const typingOnly = termLevelNames(type).find((n) => !known.has(n) && !inferred.includes(n));
    if (typingOnly) {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `the type of "${name}" uses the universe level "${typingOnly}", which is neither declared nor in its params`,
        colon.line,
        columnOf(words[i + 1] ?? colon),
        (words[next - 1] ?? colon).end + 1,
        `Declare it after the name, as in "${name}_${typingOnly}"`,
      );
    }
    return { levels: read.levels, inferred, params: read.params, bound: read.bound, type, next };
  }

  /**
   * Whether a body holds a definition of an inductive: a head with an `=`, or a head with no
   * `=` whose own body holds a term line, which is how a constructor or a member is written
   * with prose of its own.
   */
  private bodyHasDefns(depth: number): boolean {
    for (let k = this.i; k < this.lines.length; k++) {
      const line = this.lines[k];
      if (line.blank) continue;
      if (line.spaces <= depth) return false;
      if (line.spaces !== depth + INDENT || line.hasTab) continue;
      const text = line.text.trim();
      if (text === '_' || /^[A-Za-z][A-Za-z0-9]* = _$/.test(text)) return true;
      const head = this.defnHead(tokenize(line.text, line.no, line.spaces));
      if (!head) continue;
      if (head.eqAt >= 0) return true;
      for (let j = k + 1; j < this.lines.length; j++) {
        const inner = this.lines[j];
        if (inner.blank) continue;
        if (inner.spaces <= depth + INDENT) break;
        if (inner.spaces === depth + 2 * INDENT && inner.text.trimStart().startsWith('=')) return true;
      }
    }
    return false;
  }

  /**
   * A definition: the head already found, with `= rhs` or a body below it.
   *
   * It is one thing whatever it declares. With `= term` it is a constant; with `= _` it is an
   * axiom; with a body it is a constant or an axiom again, whose body holds prose and at most
   * one term line, or, when the head ends in a sort and the body holds definitions, an
   * inductive. Inside an inductive's body, `= _` is a constructor and `= term` a member.
   *
   * The body is parsed in the scope the head stands in, *without* the constant itself, which
   * is what keeps a definition from being recursive. A definition whose term does not have
   * the type it declared stays in scope but is marked faulty, since a call to it has gone
   * wrong in a way worth saying out loud.
   */
  private defn(
    depth: number,
    head: Line,
    words: Token[],
    below: Line | undefined,
    scope: Scope,
    h: Head,
    owner: Owner | undefined,
  ): Block {
    const name = h.nameTok.value;
    const at = (tok: Token) => [head.no, columnOf(tok), tok.end + 1] as const;
    const fail = (code: string, message: string, tok: Token, hint?: string): never => {
      throw new ScrollError(code, message, ...at(tok), hint);
    };
    if (!this.prelude) this.reserved(name, h.nameTok, head.no);
    if (owner?.names.has(name)) {
      fail(E.BAD_DEFINITION, `"${owner.name}.${name}" is defined twice`, h.nameTok, 'Give each definition in the body its own name');
    }

    // A rename in a derived type's body is handled in `run` (`name = ctor` with no colon). A
    // member with a colon falls through here like an inductive's.
    if (owner) this.elaborateOwner(owner, scope);
    const r = this.resolve(words, scope, owner);
    if (owner?.kind === 'closed' && r.levels.length + r.inferred.length > 0) {
      fail(
        E.BAD_DEFINITION,
        `Everything in the body of "${owner.name}" shares its universe levels, so "${name}" must not declare its own`,
        h.nameTok,
      );
    }
    // A constructor shares its family's levels and a member may add some of its own, which
    // come after, so a call writes the family's from the receiver's type and the rest itself.
    const clash = owner?.kind === 'ind' ? r.levels.find((n) => owner.levels.includes(n)) : undefined;
    if (clash) {
      fail(E.DUPLICATE_PARAM, `"${clash}" is already a universe level of "${owner!.name}"`, h.nameTok);
    }
    const levels = owner ? [...owner.levels, ...r.levels, ...r.inferred] : [...r.levels, ...r.inferred];
    const inferred = owner ? [...owner.inferred, ...r.inferred] : r.inferred;
    // What the head wrote is what a page shows of it; the rest are the params' to say.
    const written = levels.filter((n) => !inferred.includes(n));
    const eqTok = h.eqAt >= 0 ? words[h.eqAt] : undefined;
    const rhs = eqTok ? words.slice(h.eqAt + 1) : [];
    const blank = !!eqTok && isBlank(rhs);

    // `= term` or `= _` on the head may still own a body: prose, members of a derived type, or
    // nested definitions of a constant. The term on the head is what the name stands for.
    if (owner?.kind === 'ind') {
      if (owner.derived && blank) {
        fail(
          E.BAD_DEFINITION,
          `"${name}" cannot be a constructor of the derived type "${owner.name}"`,
          h.nameTok,
          'A derived type takes its constructors from its family; rename one with "name = Family.ctor", or write a member with a term',
        );
      }
      const full = `${owner.name}.${name}`;
      let line: TermBlock | undefined;
      let children: Block[] = [];
      let isBlank_ = blank;
      if (eqTok && !blank) {
        line = this.termBlock([...owner.params, ...r.params], r.bound, rhs, eqTok, scope, head.no);
      }
      if (below) {
        // Prose under the head, and — when there is no `=` on the head — the one term line.
        const mine: Owner = {
          kind: 'closed',
          name: full,
          levels,
          inferred,
          params: [...owner.params, ...r.params],
          bound: r.bound,
          names: new Set(),
          ctors: [],
          members: new Map(),
        };
        this.owners.set(depth + INDENT, mine);
        try {
          children = this.body(depth, below, scope);
        } finally {
          this.owners.delete(depth + INDENT);
        }
        const terms = children.filter((b): b is TermBlock => b.kind === 'term' && !b.blank);
        if (line && terms.length > 0) {
          throw new ScrollError(
            E.TOO_MANY_TERMS,
            `"${name}" is already defined by the term on its head, so a term line in its body is a second definition`,
            terms[0].line,
            1,
            2,
            'Leave the body for prose, or put the term in the body with no "=" on the head',
          );
        }
        if (!line) {
          const blanks = children.filter((b): b is TermBlock => b.kind === 'term');
          if (blanks.length > 1) {
            throw new ScrollError(
              E.TOO_MANY_TERMS,
              `"${name}" is defined by ${blanks.length} term lines, so which one defines it is unclear`,
              blanks[1].line,
              1,
              2,
              'Leave one "= term" or "= _" line in the body',
            );
          }
          if (terms.length === 1) {
            line = terms[0];
          } else if (blanks.length === 1 && blanks[0].blank) {
            isBlank_ = true;
          } else {
            fail(
              E.BAD_DEFINITION,
              `"${name}" has no "=" line in its body in "${owner.name}", so it is neither a constructor nor a member`,
              h.nameTok,
              'Write "= _" for a constructor and "= term" for a member, on the head or in its body',
            );
          }
        }
      } else if (!eqTok) {
        fail(
          E.BAD_DEFINITION,
          `"${name}" has no "=" in the body of "${owner.name}"`,
          h.nameTok,
          'Write "name: type = _" for a constructor and "name: type = term" for a member',
        );
      }
      if (isBlank_) return this.constructor_(owner, scope, head, h, r, full, children);
      return this.member(owner, scope, head, h, r, full, line!, children, below ? this.end : head.no);
    }

    // A derived type: a sort whose term is a family, which takes that family's constructors.
    if (!blank && (owner === undefined || owner.kind === 'closed')) {
      const family = this.derivedOf(depth, r, eqTok, rhs, below, scope);
      if (family) return this.derive(family, r, name, head, below, scope, depth);
    }

    // An inductive: a head ending in a sort, with definitions in its body.
    if (!eqTok && below && endsInSort(r.type) && this.bodyHasDefns(depth)) {
      return this.inductive(depth, head, h, r, below, scope);
    }

    let inline: TermBlock | undefined;
    if (eqTok && !blank) inline = this.termBlock(r.params, r.bound, rhs, eqTok, scope, head.no);

    let children: Block[] = [];
    if (below) {
      const mine: Owner = {
        kind: 'closed',
        name,
        levels,
        inferred,
        params: r.params,
        bound: r.bound,
        names: new Set(),
        ctors: [],
        members: new Map(),
      };
      this.owners.set(depth + INDENT, mine);
      try {
        children = this.body(depth, below, scope);
      } finally {
        this.owners.delete(depth + INDENT);
      }
    }

    const terms = children.filter((b): b is TermBlock => b.kind === 'term' && !b.blank);
    if (inline && terms.length > 0) {
      throw new ScrollError(
        E.TOO_MANY_TERMS,
        `"${name}" is already defined by the term on its head, so a term line in its body is a second definition`,
        terms[0].line,
        1,
        2,
        'Leave the body for prose and nested definitions, or put the term in the body with no "=" on the head',
      );
    }
    if (!inline && terms.length > 1) {
      throw new ScrollError(
        E.TOO_MANY_TERMS,
        `"${name}" is defined by ${terms.length} term lines, so which one defines it is unclear`,
        terms[1].line,
        1,
        2,
        'Leave one "= term" line in the definition and move the others out',
      );
    }
    const line = inline ?? terms[0];
    const declared = r.type;
    if (line) {
      line.expect = declared;
      reachable(declared, scope, line.delta);
    }
    // Checked here, before the name is in scope, because what it decides is whether
    // anything after this may call the name at all.
    const faulty = line && !check(line.params, line.term, line.delta, declared).ok;
    const def: Definition = {
      type: declared,
      params: r.params,
      levels,
      inferred,
      body: line?.term,
      faulty: faulty ? true : undefined,
    };
    registerLevels(name, def);
    scope.set(name, def);

    return {
      kind: 'defn',
      name,
      levels: written,
      declared,
      params: r.params,
      children: inline ? [inline, ...children] : children,
      body: line?.term,
      line: head.no,
      endLine: below ? this.end : head.no,
    };
  }

  /** An inductive's constructors so far, elaborated into `scope`, if there are any to be. */
  private elaborateOwner(owner: Owner, scope: Scope) {
    if (owner.kind === 'ind') owner.elaborate?.(scope);
  }

  /** `name = _` in an inductive's body: a constructor with no fields, whose type is the family. */
  private nullaryCtor(owner: Owner, scope: Scope, line: Line, words: Token[]): Block {
    const nameTok = words[0];
    const name = nameTok.value;
    if (!this.prelude) this.reserved(name, nameTok, line.no);
    if (owner.names.has(name)) {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `"${owner.name}.${name}" is defined twice`,
        line.no,
        columnOf(nameTok),
        nameTok.end + 1,
        'Give each definition in the body its own name',
      );
    }
    const type = applyArgs(
      con(`$${owner.name}`, [], owner.levels.map((n) => ({ l: 'param' as const, name: n }))),
      owner.params.map((p) => v(p.name)),
    );
    const r: Resolved = { levels: [], inferred: [], params: [], bound: new Map(owner.bound), type, next: 0 };
    return this.constructor_(owner, scope, line, { nameTok, eqAt: 1 }, r, `${owner.name}.${name}`, []);
  }

  /** `name: type = _` in an inductive's body: a constructor, an axiom whose type is its own. */
  private constructor_(
    owner: Owner,
    scope: Scope,
    head: Line,
    h: Head,
    r: Resolved,
    full: string,
    children: Block[],
  ): Block {
    const name = h.nameTok.value;
    if (r.params.length > 0 || r.levels.length > 0) {
      throw new ScrollError(
        E.BAD_DEFINITION,
        `A constructor has no levels or params of its own, but "${name}" is given some`,
        head.no,
        columnOf(h.nameTok),
        h.nameTok.end + 1,
        'It shares its family\'s; write the rest as arrows in its type',
      );
    }
    const def: Definition = { type: r.type, params: [], levels: owner.levels, inferred: owner.inferred };
    registerLevels(full, def);
    owner.names.add(name);
    owner.ctors.push({ name: full, type: r.type, line: head.no });
    scope.set(full, def);
    scope.set(name, { ...def, alias: full });
    return {
      kind: 'defn',
      name: full,
      owner: owner.name,
      levels: [],
      declared: r.type,
      params: [],
      children,
      line: head.no,
      endLine: children.length > 0 ? this.end : head.no,
    };
  }

  /**
   * `name_levels<params>: Family -> R = term` in an inductive's body: a member. The type has to take
   * the family, applied to its own params and indices, as its first param, which is what
   * `x.name` supplies. The constant it makes has the family's params, its own, and then that
   * one, in that order, so a call hands over the params that `x`'s type holds and the rest
   * that it is given.
   */
  private member(
    owner: Owner,
    scope: Scope,
    head: Line,
    h: Head,
    r: Resolved,
    full: string,
    line: TermBlock,
    children: Block[],
    endLine: number,
  ): Block {
    const name = h.nameTok.value;
    const fail = (message: string, hint?: string): never => {
      throw new ScrollError(E.BAD_DEFINITION, message, head.no, columnOf(h.nameTok), h.nameTok.end + 1, hint);
    };
    const type = r.type;
    const family = type.t === 'pi' ? peelApps(type.from).head : undefined;
    if (type.t !== 'pi' || family?.t !== 'const' || family.name !== `$${owner.name}`) {
      fail(
        `"${name}" is a member of "${owner.name}", so its type has to take "${owner.name}" as its first param`,
        `Write it as "${name}: ${owner.name} -> …", and call it as "x.${name}"`,
      );
    }
    const self = type as Extract<Type, { t: 'pi' }>;
    const prefix = owner.params;
    const params = [...prefix, ...r.params];
    line.expect = type;
    reachable(type, scope, line.delta);
    const faulty = !check(line.params, line.term, line.delta, type).ok;

    const taken = new Set(params.map((p) => p.name));
    freeVars(type, taken);
    let receiver = self.param === DEAD ? 'self' : self.param;
    while (self.param === DEAD && taken.has(receiver)) receiver += '_';
    const def: Definition = {
      type: self.to,
      params: [...params, { name: receiver, type: self.from }],
      levels: [...owner.levels, ...r.levels, ...r.inferred],
      inferred: [...owner.inferred, ...r.inferred],
      body: app(line.term, v(receiver)),
      faulty: faulty ? true : undefined,
      memberOf: { owner: owner.name, prefix: prefix.length },
    };
    setCallShape(full, { recv: def.params.length - 1, hide: prefix.length, famLevels: owner.levels.length });
    registerLevels(full, def);
    owner.names.add(name);
    owner.members.set(full, def);
    scope.set(full, def);
    scope.set(name, { ...def, alias: full });
    return {
      kind: 'defn',
      name: full,
      owner: owner.name,
      levels: r.levels,
      declared: type,
      params: r.params,
      children: children.length > 0 ? children : [line],
      body: line.term,
      line: head.no,
      endLine,
    };
  }

  /**
   * The family a head's term is, when the head is a derived type: a sort whose term is a family
   * (`Sigma<a, b>`) applied to exactly its params, with no indices. The term is the head's own
   * `= …`, or the `= …` line of its body, which is where a derived type says what it is.
   */
  private derivedOf(
    depth: number,
    r: Resolved,
    eqTok: Token | undefined,
    rhs: Token[],
    below: Line | undefined,
    scope: Scope,
  ): Derived | undefined {
    if (r.type.t !== 'sort') return undefined;
    let eq: Token | undefined = eqTok;
    let words = rhs;
    // A head may carry both `= Family<…>` and a body (renames and members). The body is not
    // the family's term; that is the `=` on the head, or the `=` line inside a body-only head.
    if (eqTok) {
      if (isBlank(rhs)) return undefined;
    } else {
      if (!below) return undefined;
      eq = undefined;
      for (let k = this.i; k < this.lines.length && !eq; k++) {
        const line = this.lines[k];
        if (line.blank) continue;
        if (line.spaces <= depth) break;
        if (line.spaces !== depth + INDENT || line.hasTab) continue;
        if (!line.text.trimStart().startsWith('=')) continue;
        const toks = tokenize(line.text, line.no, line.spaces);
        eq = toks[0];
        words = toks.slice(1);
      }
      if (!eq || isBlank(words)) return undefined;
    }
    const { head, args } = peelApps(parseTerm(words, eq!, scope, r.bound));
    if (head.t !== 'const' || !isFormer(head.name)) return undefined;
    const former = scope.get(head.name);
    const rec = scope.get(`${nameOf(head.name)}.rec`)?.recursorOf;
    if (!former || !rec || rec.indexCount !== 0 || args.length !== rec.paramNames.length) return undefined;
    return {
      family: nameOf(head.name),
      args,
      levels: head.levels,
      famLevels: former.levels,
      famParams: rec.paramNames,
      ctors: rec.ctors.map((c) => c.name),
      renames: new Map(),
    };
  }

  /**
   * A line of a derived type's body: `name = constructor`, which renames a constructor of the
   * family to `name`, as `intro = pair` under `And` makes `And.intro`. The constructor has to be
   * written the way the derived type takes it, applied to its own params.
   */
  private rename(owner: Owner, h: Head, words: Token[], scope: Scope, head: Line): Block {
    const d = owner.derived!;
    const name = h.nameTok.value;
    const fail = (message: string, hint?: string): never => {
      throw new ScrollError(E.BAD_DEFINITION, message, head.no, columnOf(h.nameTok), h.nameTok.end + 1, hint);
    };
    const eq = h.eqAt >= 0 ? words[h.eqAt] : undefined;
    if (!eq || words[1]?.kind !== 'eq' || isBlank(words.slice(h.eqAt + 1))) {
      fail(
        `"${name}" in the body of "${owner.name}" has to name a constructor of "${d.family}"`,
        `Write it as "${name} = ${d.family}.<constructor>", or give the constructor its own name`,
      );
    }
    if (!this.prelude) this.reserved(name, h.nameTok, head.no);
    if (owner.names.has(name)) fail(`"${owner.name}.${name}" is defined twice`, 'Give each constructor its own name');
    const term = this.termBlock(owner.params, owner.bound, words.slice(h.eqAt + 1), eq!, scope, head.no);
    const { head: ctor } = peelApps(term.term);
    if (ctor.t !== 'const' || !d.ctors.includes(ctor.name)) {
      fail(
        `"${name}" is not a constructor of "${d.family}"`,
        `A derived type takes the constructors of "${d.family}", which are ${d.ctors.join(', ') || 'none'}`,
      );
    }
    const want = applyArgs(con(ctor.name, [], d.levels), d.args);
    if (!sameTerm(term.term, want)) {
      fail(
        `"${name}" has to be the constructor "${ctor.name}" applied to the params of "${owner.name}", written out`,
        `Write it as "${name} = ${ctor.name}" with its params in <…>, as they are in the head`,
      );
    }
    if (d.renames.has(ctor.name)) fail(`"${ctor.name}" is renamed twice in "${owner.name}"`, 'Rename each constructor once');
    d.renames.set(ctor.name, name);
    owner.names.add(name);
    return term;
  }

  /**
   * A derived type, elaborated as a family: its params are the head's, its constructors are the
   * family's under its own names, and its recursor is made from them. Its former unfolds to the
   * family's, and each constructor to the family's constructor, so the two agree everywhere.
   */
  private derive(
    d: Derived,
    r: Resolved,
    name: string,
    head: Line,
    below: Line | undefined,
    scope: Scope,
    depth: number,
  ): Block {
    const fail = (message: string, hint?: string): never => {
      throw new ScrollError(E.BAD_DEFINITION, message, head.no, 1, undefined, hint);
    };
    const levels = [...r.levels, ...r.inferred];
    const lvMap = new Map(d.famLevels.map((n, i): [string, Level] => [n, d.levels[i]]));
    const argMap = new Map(d.famParams.map((n, i): [string, Type] => [n, d.args[i]]));
    const levelArgs: Level[] = levels.map((n) => ({ l: 'param', name: n }));
    const former = `$${d.family}`;
    const own = `$${name}`;

    // The derived former is in scope for the body, so a member may write `False -> a`.
    const bodyScope: Scope = new Map(scope);
    const formerDef: Definition = { type: piTelescope(r.params, r.type), params: [], levels, inferred: r.inferred };
    registerLevels(own, formerDef);
    bodyScope.set(own, formerDef);
    for (const p of r.params) bodyScope.set(p.name, { type: p.type, params: [], levels: [], local: true });

    const retarget = (t: Type): Type => {
      const spine = peelApps(t);
      if (
        spine.head.t === 'const' &&
        spine.head.name === former &&
        spine.args.length === d.args.length &&
        spine.args.every((a, i) => sameTerm(a, d.args[i]))
      ) {
        return applyArgs(con(own, [], levelArgs), r.params.map((p) => v(p.name)));
      }
      switch (t.t) {
        case 'sort':
        case 'var':
          return t;
        case 'app':
          return app(retarget(t.fn), retarget(t.arg));
        case 'lam':
          return lamTelescope([{ name: t.param, type: retarget(t.type) }], retarget(t.body));
        case 'pi':
          return { t: 'pi', param: t.param, from: retarget(t.from), to: retarget(t.to) };
        case 'const':
          return con(t.name, t.args.map(retarget), t.levels);
      }
    };
    const famCtorsOf = () =>
      d.ctors.map((cFull) => {
        const def = scope.get(cFull);
        if (!def) fail(`"${cFull}" is a constructor the derived type cannot see`);
        let ty = def!.type;
        for (let k = 0; k < d.famParams.length; k++) {
          if (ty.t !== 'pi') fail(`"${cFull}" does not take the params of "${d.family}"`);
          ty = (ty as Extract<Type, { t: 'pi' }>).to;
        }
        const short = d.renames.get(cFull) ?? cFull.slice(d.family.length + 1);
        return { full: `${name}.${short}`, famFull: cFull, short, type: retarget(substMany(substLevels(ty, lvMap), argMap)) };
      });
    const sortOf = (ctx: Param[], type: Type) => {
      const res = check(ctx, type, reachable(type, bodyScope), 'type');
      return res.ok && res.deriv.type.t === 'sort' ? res.deriv.type.level : undefined;
    };
    // Short names already claimed (ctors, renames, family members) so auto-projections skip them.
    const derivedTaken = new Set<string>();
    for (const c of d.ctors) derivedTaken.add(d.renames.get(c) ?? c.slice(d.family.length + 1));
    for (const s of d.renames.values()) derivedTaken.add(s);
    for (const [k, m] of scope) {
      if (!m.alias && m.memberOf?.owner === d.family && k.startsWith(`${d.family}.`)) {
        derivedTaken.add(k.slice(d.family.length + 1));
      }
    }
    const elaborateInto = (into: Scope) => {
      try {
        const famCtors = famCtorsOf();
        const e = elaborateInductive({
          name,
          levels,
          inferred: r.inferred,
          params: r.params,
          typing: r.type,
          ctors: famCtors.map((c) => ({ name: c.full, type: c.type, line: head.no })),
          line: head.no,
          sortOf,
        });
        const body = (famFull: string) => lamTelescope(r.params, applyArgs(con(famFull, [], d.levels), d.args));
        into.set(own, { ...e.former, body: body(former) });
        e.ctors.forEach((c, i) => {
          const def = { ...c.def, body: body(famCtors[i].famFull) };
          into.set(c.name, def);
          into.set(famCtors[i].short, { ...def, alias: c.name });
        });
        into.set(`${name}.rec`, e.recursor);
        for (const p of e.projections) {
          if (derivedTaken.has(p.short) || into.has(p.name)) continue;
          into.set(p.name, p.def);
          into.set(p.short, { ...p.def, alias: p.name });
        }
      } catch {
        // Reported once when every constructor and rename has been read.
      }
    };

    // An inductive owner, so `name: False -> a = …` is a member; `derived` still collects renames.
    const mine: Owner = {
      kind: 'ind',
      name,
      levels,
      inferred: r.inferred,
      params: r.params,
      bound: r.bound,
      names: derivedTaken,
      ctors: [],
      members: new Map(),
      derived: d,
    };
    mine.elaborate = elaborateInto;
    // Constructors and the recursor are ready before the body, so a member may call x.rec.
    elaborateInto(bodyScope);
    let children: Block[] = [];
    if (below) {
      this.owners.set(depth + INDENT, mine);
      try {
        children = this.body(depth, below, bodyScope);
      } finally {
        this.owners.delete(depth + INDENT);
      }
    }

    // The family line is the derived type itself, so it is checked as a type of the declared sort.
    for (const c of children) {
      if (c.kind !== 'term' || c.blank) continue;
      const { head } = peelApps(c.term);
      if (head.t === 'const' && head.name === `$${d.family}`) c.expect = r.type;
    }

    const famCtors = famCtorsOf();
    // The family's members come with it, on the same terms: `x.fst` on a `Q<a>` is `P.fst` on `a`.
    const members = [...scope]
      .filter(([k, m]) => !m.alias && m.memberOf?.owner === d.family && k.startsWith(`${d.family}.`))
      .map(([k, m]) => {
        const ownParams = m.params.slice(m.memberOf!.prefix, m.params.length - 1);
        const recv = m.params[m.params.length - 1];
        const ownLevels = m.levels.slice(d.famLevels.length);
        const clash = ownLevels.find((n) => levels.includes(n));
        if (clash !== undefined) fail(`"${clash}" is already a universe level of "${name}"`);
        const clashParam = ownParams.find((p) => r.params.some((q) => q.name === p.name));
        if (clashParam) fail(`"${clashParam.name}" is already a param of "${name}"`);
        const sub = (t: Type) => retarget(substMany(substLevels(t, lvMap), argMap));
        const params: Param[] = [
          ...r.params,
          ...ownParams.map((p) => ({ name: p.name, type: sub(p.type) })),
          { name: recv.name, type: sub(recv.type) },
        ];
        const lvs: Level[] = [...d.levels, ...ownLevels.map((n): Level => ({ l: 'param', name: n }))];
        const body = lamTelescope(
          params,
          con(k, [...d.args, ...ownParams.map((p) => v(p.name)), v(recv.name)], lvs),
        );
        const short = k.slice(d.family.length + 1);
        const def: Definition = {
          type: sub(m.type),
          params,
          levels: [...levels, ...ownLevels],
          inferred: [...r.inferred, ...(m.inferred ?? []).filter((n) => ownLevels.includes(n))],
          body,
          faulty: m.faulty,
          memberOf: { owner: name, prefix: r.params.length },
        };
        return { full: `${name}.${short}`, short, def };
      });

    const shorts = [
      ...famCtors.map((c) => c.short),
      ...members.map((m) => m.short),
      ...[...mine.members.keys()].map((k) => k.slice(name.length + 1)),
    ];
    const dup = shorts.find((s, i) => shorts.indexOf(s) !== i);
    if (dup !== undefined) {
      fail(`two constructors or members of "${name}" are called "${dup}"`, 'Rename one of them, as in "name = Family.constructor"');
    }

    // Final elaboration into the outer scope, with every rename the body collected.
    // Re-exported family members overwrite auto-projections of the same short name; both
    // agree for Prod/Sigma, and structureOf still names the projection the η rule uses.
    elaborateInto(scope);
    for (const m of members) {
      registerLevels(m.full, m.def);
      setCallShape(m.full, { recv: m.def.params.length - 1, hide: r.params.length, famLevels: levels.length });
      scope.set(m.full, m.def);
      scope.set(m.short, { ...m.def, alias: m.full });
    }
    for (const [k, v] of mine.members) {
      scope.set(k, v);
      scope.set(k.slice(name.length + 1), { ...v, alias: k });
    }
    const elaborated = elaborateInductive({
      name,
      levels,
      inferred: r.inferred,
      params: r.params,
      typing: r.type,
      ctors: famCtors.map((c) => ({ name: c.full, type: c.type, line: head.no })),
      line: head.no,
      sortOf,
    });
    // Projections not already filled by a re-export or a user member.
    const takenShorts = new Set(shorts);
    for (const p of elaborated.projections) {
      if (takenShorts.has(p.short) || scope.has(p.name)) continue;
      scope.set(p.name, p.def);
      scope.set(p.short, { ...p.def, alias: p.name });
    }
    return {
      kind: 'inductive',
      name,
      levels: r.levels,
      params: r.params,
      typing: r.type,
      indices: elaborated.indices,
      sort: { t: 'sort', level: elaborated.sort },
      ctors: elaborated.ctors.map((c, i) => ({ name: c.name, type: famCtors[i].type })),
      recursor: elaborated.recursor,
      children,
      line: head.no,
      endLine: this.end,
    };
  }

  /**
   * A head ending in a sort, with definitions in its body: an inductive. The `= _` ones are
   * its constructors, the axioms of the family, and the `= term` ones are its members.
   * Elaboration then checks positivity, universes and the shape of each constructor, and
   * makes the recursor.
   */
  private inductive(
    depth: number,
    head: Line,
    h: Head,
    r: Resolved,
    below: Line,
    scope: Scope,
  ): Block {
    const name = h.nameTok.value;
    const levels = [...r.levels, ...r.inferred];
    const inferred = r.inferred;
    const params = r.params;
    const typing = r.type;

    // The former goes in first, so the constructor lines can write `Vec_u<A, n>` / `Nat`.
    const bodyScope: Scope = new Map(scope);
    const formerDef: Definition = { type: piTelescope(params, typing), params: [], levels: [...levels], inferred };
    registerLevels(`$${name}`, formerDef);
    bodyScope.set(`$${name}`, formerDef);
    // Constructor types are read with the params in scope as constants of their types.
    for (const p of params) bodyScope.set(p.name, { type: p.type, params: [], levels: [], local: true });

    const sortOf = (ctx: Param[], type: Type) => {
      const res = check(ctx, type, reachable(type, bodyScope), 'type');
      return res.ok && res.deriv.type.t === 'sort' ? res.deriv.type.level : undefined;
    };
    const mine: Owner = {
      kind: 'ind',
      name,
      levels,
      inferred,
      params,
      bound: r.bound,
      names: new Set(),
      ctors: [],
      members: new Map(),
    };
    /** Structure field projections; a user member of the same short name wins. */
    const installProjs = (
      into: Scope,
      e: ReturnType<typeof elaborateInductive>,
      taken: Set<string>,
      aliases: boolean,
    ) => {
      for (const p of e.projections) {
        if (taken.has(p.short) || into.has(p.name)) continue;
        into.set(p.name, p.def);
        if (aliases) into.set(p.short, { ...p.def, alias: p.name });
      }
    };
    mine.elaborate = (into) => {
      try {
        const e = elaborateInductive({ name, levels, inferred, params, typing, ctors: [...mine.ctors], line: head.no, sortOf });
        into.set(`$${name}`, e.former);
        for (const c of e.ctors) into.set(c.name, c.def);
        into.set(`${name}.rec`, e.recursor);
        installProjs(into, e, mine.names, true);
      } catch {
        // Whatever is wrong with the constructors so far is reported once, when all are read.
      }
    };
    this.owners.set(depth + INDENT, mine);
    let children: Block[];
    try {
      children = this.body(depth, below, bodyScope);
    } finally {
      this.owners.delete(depth + INDENT);
    }
    const ctors = mine.ctors;

    const elaborated = elaborateInductive({ name, levels, inferred, params, typing, ctors, line: head.no, sortOf });
    scope.set(`$${name}`, elaborated.former);
    for (const c of elaborated.ctors) scope.set(c.name, c.def);
    scope.set(`${name}.rec`, elaborated.recursor);
    for (const [k, v] of mine.members) scope.set(k, v);
    installProjs(scope, elaborated, mine.names, false);

    return {
      kind: 'inductive',
      name,
      levels: r.levels,
      params,
      typing,
      indices: elaborated.indices,
      sort: { t: 'sort', level: elaborated.sort },
      ctors: ctors.map(({ name: n, type }) => ({ name: n, type })),
      recursor: elaborated.recursor,
      children,
      line: head.no,
      endLine: this.end,
    };
  }

  /** A term line on its own: the `=` and the term, which is closed except for a constant's own params. */
  private term(words: Token[], scope: Scope, no: number, owner: Owner | undefined): Block {
    const closed = owner?.kind === 'closed' ? owner : undefined;
    const rhs = words.slice(1);
    if (isBlank(rhs)) {
      return {
        kind: 'term',
        term: v('_'),
        params: closed?.params ?? [],
        bound: closed?.bound ?? new Map(),
        delta: {},
        blank: true,
        line: no,
        endLine: no,
      };
    }
    return this.termBlock(closed?.params ?? [], closed?.bound ?? new Map(), rhs, words[0], scope, no);
  }

  /** The term after an `=`, under the params before it. */
  private termBlock(
    params: Param[],
    bound: Map<string, Type>,
    rhs: Token[],
    eq: Token,
    scope: Scope,
    no: number,
  ): TermBlock {
    const term = parseTerm(rhs, eq, scope, bound);

    // Nothing is inferred, so a free variable with no param to type it has no type at all.
    for (const free of freeVars(term)) {
      if (params.some((p) => p.name === free) || scope.has(free)) continue;
      throw new ScrollError(
        E.FREE_VARIABLE,
        `"${free}" is free in this term and nothing gives it a type`,
        no,
        columnOf(eq),
        eq.end + 1,
        `Bind it with a "(${free}: T) =>" in front of the term, or give the definition a param "${free}: T"`,
      );
    }

    // What the params' types reach is needed too: converting against one may unfold or ι-reduce.
    const delta: Delta = {};
    for (const p of params) reachable(p.type, scope, delta);
    reachable(term, scope, delta);

    return { kind: 'term', term, params, bound, delta, line: no, endLine: no };
  }

  /**
   * That the quote about to start is not a definition's body that drifted away from its head.
   *
   * A definition is its head and its body, with nothing between them, so a blank line makes
   * the head an ordinary mention of the name and the body an unrelated quote. That reads
   * almost right and means something quite different, which is worth saying out loud.
   */
  private notAnOrphanedHead(depth: number, quote: Line, scope: Scope) {
    let at = this.i - 1;
    while (at >= 0 && this.lines[at].blank) at--;
    const above = this.lines[at];
    if (!above || above.spaces !== depth || at === this.i - 1) return;
    const words = tokenize(above.text, above.no, above.spaces);
    const head = this.defnHead(words);
    if (!head || head.eqAt >= 0) return;
    if (!this.resolvable(words, scope, this.owners.get(depth))) return;
    throw new ScrollError(
      E.BAD_DEFINITION,
      `A blank line between "${head.nameTok.value}" and the body below it, which leaves the definition with nothing in it`,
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

/**
 * What every document starts with: the inductives of `prelude.ts`, read once. Only their full
 * names stay (`Prod.fst`, never `fst`), and each is marked built in.
 */
let PRELUDE_SCOPE: Scope | undefined;
function preludeScope(): Scope {
  if (!PRELUDE_SCOPE) {
    const scope = new Parser(splitLines(PRELUDE), true).scope();
    for (const [name, def] of [...scope]) {
      if (def.alias) scope.delete(name);
      else def.builtin = true;
    }
    // Short names a term writes for the built-ins: injections, True.true, Void.absurd.
    for (const [short, full] of [['inl', 'Sum.inl'], ['inr', 'Sum.inr'], ['true', 'True.true'], ['absurd', 'Void.absurd']] as const) {
      const def = scope.get(full);
      if (def) scope.set(short, { ...def, alias: full });
    }
    PRELUDE_SCOPE = scope;
  }
  return new Map(PRELUDE_SCOPE);
}

export function parseScroll(source: string): Document {
  return new Parser(splitLines(source)).parse();
}
