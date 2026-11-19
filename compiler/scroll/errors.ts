/**
 * A located problem, as reported to the user.
 *
 * There is only one kind now. Nothing in a line can be malformed — every character is either
 * a sigil with a name touching it or plain text — so the only way to write something the
 * compiler cannot read is to indent it wrongly. All three codes below are about indentation,
 * they are thrown rather than collected, and the first one stops the parse, the way Python's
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
 * S004 to S024 and every D code are retired and must not be reused. They belonged to the
 * formal layer — definitions, terms, types and name resolution — which this language does
 * not have. Reusing a number would make an old diagnostic in a cache or a log mean something
 * new, so the three below keep the numbers they have always had and the rest stay spent.
 */
export const E = {
  /** A tab in a line's indentation, where only spaces can be counted reliably. */
  TAB: 'S001',
  /** Indentation that is not a whole number of levels. */
  ODD_INDENT: 'S002',
  /** Indentation that jumps more than one level at once. */
  UNEXPECTED_INDENT: 'S003',
} as const;
