/**
 * A located problem, as reported to the user.
 *
 * Problems come from three places: indentation, a term that will not parse, and a term that
 * parses but calls a constant nothing defines. Nothing else can be wrong, because every
 * character of prose is either a sigil with a name touching it or plain text. All of them
 * are thrown rather than collected, and the first one stops the parse, the way Python's
 * IndentationError does.
 */
export interface Problem {
  code: string;
  message: string;
  /** 1-based source line. */
  line: number;
  /** 1-based column where the problem starts. */
  column: number;
  /** 1-based column just past the problem; defaults to the end of the line. */
  endColumn?: number;
  hint?: string;
}

export class ScrollError extends Error implements Problem {
  constructor(
    readonly code: string,
    message: string,
    /** 1-based source line. */
    readonly line: number,
    /** 1-based column where the problem starts. */
    readonly column = 1,
    /** 1-based column just past the problem; defaults to the end of the line. */
    readonly endColumn?: number,
    readonly hint?: string,
  ) {
    super(message);
    this.name = 'ScrollError';
  }
}

/**
 * Syntax error codes, so tests and docs can refer to them by name.
 *
 * S004 to S024 and every D code are retired and must not be reused. They belonged to a
 * formal layer of definitions, types and name resolution that this language does not have.
 * The term codes are new numbers rather than the old ones for the same reason: an old
 * diagnostic sitting in a cache or a log must not come to mean something new.
 */
export const E = {
  /** A tab in a line's indentation, where only spaces can be counted reliably. */
  TAB: 'S001',
  /** Indentation that is not a whole number of levels. */
  ODD_INDENT: 'S002',
  /** Indentation that jumps more than one level at once, or a body under a term line. */
  UNEXPECTED_INDENT: 'S003',

  /** `=` with no term after it, `()`, or a binder with nothing to bind over. */
  EMPTY_TERM: 'S025',
  /** A `(` in a term with no `)` on the line. */
  UNCLOSED_GROUP: 'S026',
  /** A `)` in a term with nothing open to close. */
  UNEXPECTED_CLOSE: 'S027',
  /** A word a term cannot contain, such as an operator or a stray comma. */
  NOT_A_TERM: 'S028',
  /** `@Name` in a term without the brackets that make it a call. */
  CALL_NEEDS_ARGS: 'S029',
  /** A term calling a constant that nothing in scope defines. */
  UNKNOWN_CONSTANT: 'S030',
  /** A call whose argument count is not the constant's parameter count. */
  BAD_ARITY: 'S031',
  /** A definition head that is not `@Name` and a bracketed list of parameter names. */
  BAD_DEFINITION: 'S032',
  /** A definition body holding more than one term line, so which one defines it is unclear. */
  TOO_MANY_TERMS: 'S033',
  /** A `:` with nothing after it that could be a type. */
  BAD_TYPE: 'S034',
  /** A base type nothing in scope declares. */
  UNKNOWN_TYPE: 'S035',
  /** Retired: `*` is no longer a sort token; between two types it is their product. */
  STAR_IN_TYPE: 'S036',
  /** A free variable in a term line that the params do not give a type to. */
  FREE_VARIABLE: 'S037',
  /** A type used where a term belongs, or a term where a type belongs. */
  WRONG_SORT: 'S038',
  /** Two params on one term line with the same name. */
  DUPLICATE_PARAM: 'S039',
  /** A binder with no type on it, which cannot be inferred because nothing here is. */
  MISSING_TYPE: 'S040',
  /** A definition whose name is a keyword: a sort, `rec`, `Unit`, `Void` or `Prod`. */
  RESERVED_NAME: 'S041',
  /** A constructor whose type does not end in its family at the family's levels and params. */
  BAD_CTOR_RESULT: 'S042',
  /** The family occurring in a constructor other than as a whole, direct recursive field. */
  BAD_RECURSIVE_OCCURRENCE: 'S043',
  /** A constructor field living in a universe above the family's own. */
  CTOR_UNIVERSE: 'S044',
  /** A member call `x.name(...)` on something with no known type, or a type with no such member. */
  NO_MEMBER: 'S045',
  /** A constructor's short name that two families both have, so it has to be written in full. */
  AMBIGUOUS_CONSTRUCTOR: 'S046',
} as const;
