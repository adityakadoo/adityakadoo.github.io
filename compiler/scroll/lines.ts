/**
 * Line splitting. The language is line-and-indent based, so this is its whole "lexer".
 * Indentation is NOT validated here: code and math fences hold raw text where odd
 * indentation is legal. The parser validates it for structural lines only.
 */

/** Spaces per indent level. */
export const INDENT = 2;

export interface Line {
  /** 1-based line number in the original file. */
  no: number;
  /** The line without its line ending. */
  text: string;
  /** Count of leading spaces. */
  spaces: number;
  /** True if the leading whitespace contains a tab. */
  hasTab: boolean;
  /** Empty or whitespace-only. */
  blank: boolean;
}

export function makeLine(no: number, text: string): Line {
  const trimmed = text.replace(/\s+$/, '');
  const lead = /^[ \t]*/.exec(text)![0];
  return {
    no,
    text: trimmed,
    spaces: lead.length - lead.replace(/^ */, '').length,
    hasTab: lead.includes('\t'),
    blank: trimmed.length === 0,
  };
}

export function splitLines(source: string): Line[] {
  return source.split(/\r\n|\n|\r/).map((text, i) => makeLine(i + 1, text));
}
