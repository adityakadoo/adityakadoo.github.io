/**
 * The scroll compiler: source text in, `{ html, headings, diagnostics }` out.
 *
 *   split lines -> parse (indentation and blank lines) -> tree -> tokenize each line -> HTML
 *
 * There is one error discipline, because there is one kind of error. Only indentation can be
 * wrong, and a file whose indentation is wrong has no tree to carry on with, so the first
 * problem stops the compile and the page shows that error instead of the note.
 */
import type { Diagnostic, Span } from '../types';
import type { Document } from './ast';
import { ScrollError, type Problem } from './errors';
import { parseScroll } from './parse';
import { renderHtml, type Rendered } from './render';

export interface ScrollResult extends Rendered {
  diagnostics: Diagnostic[];
  /** The tree, when the file parsed. */
  ast?: Document;
}

function toDiagnostic(p: Problem, source: string, file: string): Diagnostic {
  const lines = source.split(/\r\n|\n|\r/);
  const offsetOf = (line: number, column: number) => {
    let offset = 0;
    for (let i = 0; i < line - 1; i++) offset += lines[i].length + 1;
    return offset + column - 1;
  };
  const text = lines[p.line - 1] ?? '';
  const endColumn = p.endColumn ?? Math.max(text.length + 1, p.column + 1);
  const span: Span = {
    file,
    start: { line: p.line, column: p.column, offset: offsetOf(p.line, p.column) },
    end: { line: p.line, column: endColumn, offset: offsetOf(p.line, endColumn) },
  };
  return { severity: 'error', code: p.code, message: p.message, span, hint: p.hint };
}

const escapeHtml = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/** A readable in-page error box, so a mistake in dev shows up right where you are looking. */
function errorHtml(d: Diagnostic, source: string): string {
  const span = d.span!;
  const lines = source.split(/\r\n|\n|\r/);
  const from = Math.max(1, span.start.line - 2);
  const to = Math.min(lines.length, span.start.line + 2);
  const width = String(to).length;
  const excerpt: string[] = [];
  for (let n = from; n <= to; n++) {
    excerpt.push(`${String(n).padStart(width)} | ${lines[n - 1]}`);
    if (n === span.start.line) {
      const len = Math.max(1, span.end.column - span.start.column);
      excerpt.push(`${' '.repeat(width)} | ${' '.repeat(span.start.column - 1)}${'^'.repeat(len)}`);
    }
  }
  const hint = d.hint ? `<p><em>${escapeHtml(d.hint)}</em></p>` : '';
  return (
    `<div class="compile-error" role="alert" style="border-left:4px solid #c0392b;padding:.5rem 1rem;margin-bottom:1rem;background:rgba(192,57,43,.08)">` +
    `<p><strong>${d.code}</strong> ${escapeHtml(d.message)}</p>` +
    `<p><code>${escapeHtml(span.file)}:${span.start.line}:${span.start.column}</code></p>` +
    hint +
    `<pre style="overflow-x:auto"><code>${escapeHtml(excerpt.join('\n'))}</code></pre>` +
    `</div>`
  );
}

/**
 * @param source note text with the frontmatter replaced by blank lines, so that
 *               line numbers match the file on disk.
 */
export async function compileScroll(source: string, file: string): Promise<ScrollResult> {
  let ast: Document;
  try {
    ast = parseScroll(source);
  } catch (e) {
    if (!(e instanceof ScrollError)) throw e;
    const diagnostic = toDiagnostic(e, source, file);
    return { html: errorHtml(diagnostic, source), headings: [], diagnostics: [diagnostic] };
  }

  const { html, headings } = renderHtml(ast);
  return { html, headings, diagnostics: [], ast };
}

export { ScrollError } from './errors';
export { parseScroll } from './parse';
