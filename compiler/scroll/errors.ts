/**
 * A located problem, as reported to the user.
 *
 * Problems come from two places. Indentation can be wrong anywhere, and a term line can be
 * malformed; nothing else can be, because every character of prose is either a sigil with a
 * name touching it or plain text. All of them are thrown rather than collected, and the
 * first one stops the parse, the way Python's IndentationError does.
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
  /** A word a term cannot contain, such as `@code` or an operator. */
  NOT_A_TERM: 'S028',
} as const;
