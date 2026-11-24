/**
 * The lexer: one line of text in, a flat list of tokens out.
 *
 * Four sigils carry meaning inside a line, and nothing else does:
 *
 *   @name   const       a constant; in a term it is called, in prose it is set bold
 *   #name   underline   underlined
 *   \name   lambda      a binder in a term; in prose, maths / code / raw with the `\`
 *   &name   all         a binder in a type; in prose, a translucent red highlight
 *
 * A sigil is only a sigil when an identifier follows it immediately, so `# hash` and a lone
 * `@` are plain text and a sentence can end in a colon. `\` followed by anything that cannot
 * start an identifier escapes it, so `\@`, `\:`, `\#`, `\(` and `\\` are those characters
 * literally. That is unambiguous because `\` followed by a letter or digit is always a
 * lambda, and it reads the way LaTeX already does.
 *
 * Six things are structural, because a term and its types need them: `(`, `)` and `,` for a
 * call's arguments, `=` for the term in a term line, and `:`, `->` and `*` for the types.
 * They are tokens everywhere, but only a term or a definition gives them a meaning; in prose
 * they are printed as themselves, so a sentence can still end in a colon and `**stars**` is
 * still asterisks. Everything else — braces, semicolons, a lone dash — is ordinary text,
 * because structure otherwise comes from indentation and blank lines.
 *
 * `:` used to mark emphasis. It opens a type now, and there is no emphasis sigil.
 *
 * Every token carries its line, its offsets into that line and the whitespace in front of
 * it, which is what lets the renderer reproduce a line exactly as it was written.
 */

export type TokenKind =
  | 'const'
  | 'underline'
  | 'lambda'
  | 'all'
  | 'iden'
  | 'text'
  | 'open'
  | 'close'
  | 'comma'
  | 'eq'
  | 'colon'
  | 'arrow'
  | 'star';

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

/** `iden` as specified: ASCII letters, digits and underscore. */
const IDENT = /[_A-Za-z0-9]/;

const SIGIL: Record<string, TokenKind> = {
  '@': 'const',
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
  '*': 'star',
};

/** The one structural thing longer than a character, so it is looked for first. */
const arrowAt = (text: string, p: number) => text[p] === '-' && text[p + 1] === '>';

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
      while (q < text.length && IDENT.test(text[q])) q++;
      if (q > p + 1) {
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

    if (IDENT.test(text[p])) {
      const start = p;
      while (p < text.length && IDENT.test(text[p])) p++;
      push('iden', start, p);
      continue;
    }

    const start = p;
    while (
      p < text.length &&
      !/\s/.test(text[p]) &&
      !SIGIL[text[p]] &&
      !STRUCTURAL[text[p]] &&
      !IDENT.test(text[p]) &&
      !arrowAt(text, p)
    ) {
      p++;
    }
    push('text', start, p);
  }

  return out;
}
