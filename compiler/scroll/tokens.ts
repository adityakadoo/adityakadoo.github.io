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
 * After `@Name`, a dotted member with no space (`.ctor`) is folded into the constant name, so
 * `@Nat.zero` is one token whose value is `Nat.zero`. That keeps constructors distinct from
 * the recursor `@Nat` without a separate `.rec` spelling.
 *
 * Identifiers are `[_A-Za-z][_A-Za-z0-9]*`. A run of digits is a **number**. The reserved
 * sort keywords `Prop`, `Type`, and `Sort` are recognised as `sort` tokens rather than names.
 * Universe levels use `<`, `>`, and `+` as structural marks (`Type<0>`, `u+1`, `max<a,b>`).
 *
 * Structural marks: `(`, `)`, `,`, `=`, `:`, `->`, `<`, `>`, and `+`. A lone `*` is
 * ordinary text — sorts are written `Prop` / `Type<ℓ>` / `Sort<ℓ>`, not `*`.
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
  | 'lt'
  | 'gt'
  | 'plus';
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
const IDEN_START = /[_A-Za-z]/;
/** Continuation of an identifier. */
const IDEN_CONT = /[_A-Za-z0-9]/;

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

/** `Prop`, `Type`, and `Sort` — the reserved sort keywords. */
export const isSortName = (name: string): boolean =>
  name === 'Prop' || name === 'Type' || name === 'Sort';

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
        while (q < text.length && IDEN_CONT.test(text[q])) q++;
        // `@Nat.zero` folds the dotted member into the constant name; no space before `.`,
        // and one member at most, so `@a.b.c` is `@a.b` and then text.
        if (sigil === 'const') {
          if (
            q < text.length &&
            text[q] === '.' &&
            q + 1 < text.length &&
            IDEN_START.test(text[q + 1])
          ) {
            q++;
            while (q < text.length && IDEN_CONT.test(text[q])) q++;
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
      !/[0-9]/.test(text[p]) &&
      !arrowAt(text, p)
    ) {
      p++;
    }
    push('text', start, p);
  }

  return out;
}
