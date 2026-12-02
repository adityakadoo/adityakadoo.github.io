/**
 * The lexer: one line of text in, a flat list of tokens out.
 *
 * Five sigils carry meaning inside a line, and nothing else does:
 *
 *   @name   const       a constant; in a term it is called, in prose it is set bold
 *   $name   ind         an inductive type former; in a type it names the family
 *   #name   underline   underlined
 *   \name   lambda      a binder in a term; in prose, maths / code / raw with the `\`
 *   &name   all         a binder in a type; in prose, a translucent red highlight
 *
 * A sigil is only a sigil when an identifier follows it immediately, so `# hash` and a lone
 * `@` are plain text and a sentence can end in a colon. `\` followed by anything that cannot
 * start an identifier escapes it, so `\@`, `\$`, `\:`, `\#`, `\(` and `\\` are those characters
 * literally.
 *
 * After `@Name`, every dotted member with no space (`.ctor`) is folded into the constant name,
 * so `@Nat.zero` is one token whose value is `Nat.zero`, and `@A.b.c` is `A.b.c`. That keeps
 * constructors and members distinct from the type former `@Nat` itself. A `.member` after anything else is left as text, and the term parser reads it
 * as a member call on what stands before it.
 *
 * Identifiers are `[A-Za-z][A-Za-z0-9]*`: no underscore inside one, because `_` is a mark of
 * its own, **under**, which opens a list of universe levels (`Prod_u,v`, `Type_0`, `Sort_u+1`)
 * or stands alone for a missing definition (`= _`). A run
 * of digits is a **number**. The reserved sort keywords `Prop`, `Type`, and `Sort` are
 * recognised as `sort` tokens rather than names. The names after a sigil (`@a_1`, `\x_1`) keep
 * their underscores, since they are for prose, where a subscript is set from them.
 * Universe levels use `_`, `,`, `<`, `>` and `+` (`Type_0`, `u+1`, `max<a,b>`).
 *
 * Structural marks: `(`, `)`, `,`, `=`, `:`, `->`, `=>`, `<`, `>`, and `+`. A lone `*` is
 * text here, as a `.` is: it is the term parser that reads one between two types as their
 * product, and prose never does. Sorts are written `Prop` / `Type_ℓ` / `Sort_ℓ`, not `*`.
 *
 * Every token carries its line, its offsets into that line and the whitespace in front of
 * it, which is what lets the renderer reproduce a line exactly as it was written.
 */

export type TokenKind =
  | 'const'
  | 'ind'
  | 'underline'
  | 'lambda'
  | 'all'
  | 'iden'
  | 'sort'
  | 'number'
  | 'text'
  | 'open'
  | 'close'
  | 'comma'
  | 'eq'
  | 'colon'
  | 'arrow'
  | 'darrow'
  | 'lt'
  | 'gt'
  | 'plus'
  | 'under';
export interface Token {
  kind: TokenKind;
  /** Exactly as written, sigil or backslash included. */
  raw: string;
  /** What it names (`@Sum` -> `Sum`) or stands for (`\@` -> `@`). */
  value: string;
  /** 1-based source line. */
  line: number;
  /** Offsets into the full text of that line, `[start, end)`. */
  start: number;
  end: number;
  /** The whitespace immediately before it on its line; empty at the start of the line. */
  pre: string;
}

/** First character of an identifier. */
const IDEN_START = /[A-Za-z]/;
/** Continuation of an identifier, and of a name after a sigil, which may hold underscores. */
const IDEN_CONT = /[A-Za-z0-9]/;
const SIGIL_CONT = /[_A-Za-z0-9]/;

const SIGIL: Record<string, TokenKind> = {
  '@': 'const',
  '$': 'ind',
  '#': 'underline',
  '\\': 'lambda',
  '&': 'all',
};

const STRUCTURAL: Record<string, TokenKind> = {
  '(': 'open',
  ')': 'close',
  ',': 'comma',
  '=': 'eq',
  ':': 'colon',
  '<': 'lt',
  '>': 'gt',
  '+': 'plus',
};

/** The one structural thing longer than a character, so it is looked for first. */
const arrowAt = (text: string, p: number) => text[p] === '-' && text[p + 1] === '>';
/** The other one, `=>`, which a lambda is written with. */
const fatArrowAt = (text: string, p: number) => text[p] === '=' && text[p + 1] === '>';

/** `Prop`, `Type`, and `Sort` — the reserved sort keywords. */
export const isSortName = (name: string): boolean =>
  name === 'Prop' || name === 'Type' || name === 'Sort';

/**
 * The inductives every document starts with: `Unit`, `Void` and `Prod`. They are names, so they
 * are looked up like any other, but they are reserved, and a term has sugar for each of them.
 */
export const BUILTIN_TYPES: readonly string[] = ['Unit', 'Void', 'Prod', 'Sum', 'Sigma', 'True', 'False'];
export const isBuiltinType = (name: string): boolean => BUILTIN_TYPES.includes(name);

/** Short constructors of Sum that a term may write without the family name. */
export const SUM_INJ: readonly string[] = ['inl', 'inr'];

/** The recursor, which every inductive has as a member and nothing else may be called. */
export const REC = 'rec';

/** Level operators, which are keywords only where a level is read: `Type_max<u,v>`. */
export const LEVEL_OPS: readonly string[] = ['max', 'imax'];

/** Names that cannot be defined, by any definition, constructor or member. */
export const isReserved = (name: string): boolean => isSortName(name) || isBuiltinType(name) || name === REC;

/** 1-based column of a token, for diagnostics. */
export const columnOf = (t: Token) => t.start + 1;

/**
 * Scan one line.
 *
 * @param text the full text of the line, indentation included
 * @param line its 1-based number
 * @param from where to start scanning, i.e. past the indentation; offsets stay absolute
 *             within `text` so diagnostics can point at a real column
 */
export function tokenize(text: string, line: number, from = 0): Token[] {
  const out: Token[] = [];
  let p = from;
  let gap = from;

  const push = (kind: TokenKind, start: number, end: number, value?: string) => {
    const raw = text.slice(start, end);
    out.push({ kind, raw, value: value ?? raw, line, start, end, pre: text.slice(gap, start) });
    gap = end;
  };

  while (p < text.length) {
    if (/\s/.test(text[p])) {
      p++;
      continue;
    }

    if (arrowAt(text, p)) {
      push('arrow', p, p + 2);
      p += 2;
      continue;
    }
    if (fatArrowAt(text, p)) {
      push('darrow', p, p + 2);
      p += 2;
      continue;
    }

    const structural = STRUCTURAL[text[p]];
    if (structural) {
      push(structural, p, p + 1);
      p++;
      continue;
    }

    const sigil = SIGIL[text[p]];
    if (sigil) {
      const start = p;
      let q = p + 1;
      if (q < text.length && IDEN_START.test(text[q])) {
        q++;
        while (q < text.length && SIGIL_CONT.test(text[q])) q++;
        // `@Nat.zero` folds each dotted member into the constant name (`const : "@" iden
        // member*`); no space before a `.`, and an identifier has to follow it.
        if (sigil === 'const') {
          while (
            q < text.length &&
            text[q] === '.' &&
            q + 1 < text.length &&
            IDEN_START.test(text[q + 1])
          ) {
            q++;
            while (q < text.length && SIGIL_CONT.test(text[q])) q++;
          }
        }
        push(sigil, start, q, text.slice(start + 1, q));
        p = q;
        continue;
      }
      // No identifier follows. For `\` the next character is escaped; otherwise it is text.
      if (text[p] === '\\' && p + 1 < text.length && !/\s/.test(text[p + 1])) {
        push('text', p, p + 2, text[p + 1]);
        p += 2;
        continue;
      }
      push('text', p, p + 1);
      p++;
      continue;
    }

    if (/[0-9]/.test(text[p])) {
      const start = p;
      while (p < text.length && /[0-9]/.test(text[p])) p++;
      push('number', start, p);
      continue;
    }

    if (text[p] === '_') {
      push('under', p, p + 1);
      p++;
      continue;
    }

    if (IDEN_START.test(text[p])) {
      const start = p;
      p++;
      while (p < text.length && IDEN_CONT.test(text[p])) p++;
      const value = text.slice(start, p);
      push(isSortName(value) ? 'sort' : 'iden', start, p, value);
      continue;
    }

    const start = p;
    while (
      p < text.length &&
      !/\s/.test(text[p]) &&
      !SIGIL[text[p]] &&
      !STRUCTURAL[text[p]] &&
      !IDEN_START.test(text[p]) &&
      text[p] !== '_' &&
      !/[0-9]/.test(text[p]) &&
      !arrowAt(text, p) &&
      !fatArrowAt(text, p)
    ) {
      p++;
    }
    push('text', start, p);
  }

  return out;
}
