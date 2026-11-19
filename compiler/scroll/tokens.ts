/**
 * The lexer: one line of text in, a flat list of tokens out.
 *
 * Five sigils carry meaning inside a line, and nothing else does:
 *
 *   @name   code        set in the monospace face, the way backticks do in markdown
 *   :name   emph        set in italics
 *   #name   underline   underlined
 *   $name   math-sym    the LaTeX symbol of that name: `$alpha` is α
 *   \name   math-txt    the name itself, set as inline mathematics: `\n` is an italic n
 *
 * A sigil is only a sigil when an identifier follows it immediately, so `# hash` and a lone
 * `@` are plain text and a sentence can end in a colon. `\` followed by anything that cannot
 * start an identifier escapes it, so `\@`, `\:`, `\#`, `\$` and `\\` are those characters
 * literally. That is unambiguous because `\` followed by a letter or digit is always
 * math-txt, and it reads the way LaTeX already does.
 *
 * There are no structural characters. Brackets, commas, semicolons and braces are ordinary
 * text, because structure comes from indentation and from blank lines, never from a line's
 * contents.
 *
 * Every token carries its line, its offsets into that line and the whitespace in front of
 * it, which is what lets the renderer reproduce a line exactly as it was written.
 */

export type TokenKind = 'code' | 'emph' | 'underline' | 'mathsym' | 'mathtxt' | 'iden' | 'text';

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
  '@': 'code',
  ':': 'emph',
  '#': 'underline',
  $: 'mathsym',
  '\\': 'mathtxt',
};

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
    while (p < text.length && !/\s/.test(text[p]) && !SIGIL[text[p]] && !IDENT.test(text[p])) p++;
    push('text', start, p);
  }

  return out;
}
