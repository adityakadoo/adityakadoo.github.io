/**
 * Notes compiler: source file in, `CompiledNote` out.
 *
 * Two front ends share one output contract:
 *   - `scroll`: the new indentation-based language (`compiler/scroll/`)
 *   - `legacy`: the old Markdown pipeline, kept so existing notes render unchanged
 *
 * Which one runs is decided per note, so notes can migrate one at a time:
 *   1. `compiler:` in the frontmatter (`scroll` or `legacy`), if present
 *   2. otherwise by file extension: `.scroll` -> scroll, anything else -> legacy
 */
import { parseFrontmatter } from '@astrojs/markdown-remark';
import { renderLegacyMarkdown } from './legacy/markdown';
import { compileScroll } from './scroll';
import { SCHEMA_VERSION, type CompiledNote, type Diagnostic, type NoteSource } from './types';

export * from './types';
export { idFromPath, isNoteFile, listNoteFiles, readNoteSource, sourceFingerprint } from './project';

export const COMPILERS = ['scroll', 'legacy'] as const;
export type CompilerName = (typeof COMPILERS)[number];

function chooseCompiler(source: NoteSource, meta: Record<string, unknown>, diagnostics: Diagnostic[]): CompilerName {
  const byExtension: CompilerName = source.file.endsWith('.scroll') ? 'scroll' : 'legacy';
  const requested = meta.compiler;
  if (requested === undefined) return byExtension;
  if ((COMPILERS as readonly unknown[]).includes(requested)) return requested as CompilerName;
  diagnostics.push({
    severity: 'error',
    code: 'C001',
    message: `Unknown compiler "${String(requested)}" in frontmatter; expected one of: ${COMPILERS.join(', ')}`,
  });
  return byExtension;
}

export async function compileNote(source: NoteSource): Promise<CompiledNote> {
  const diagnostics: Diagnostic[] = [];
  // Frontmatter is replaced by blank lines (not removed) so scroll line numbers match the file.
  const { frontmatter: meta, content } = parseFrontmatter(source.raw, { frontmatter: 'empty-with-lines' });
  const compiler = chooseCompiler(source, meta, diagnostics);

  const base = {
    schemaVersion: SCHEMA_VERSION,
    ref: { collection: source.collection, id: source.id, file: source.file },
    deps: [] as string[],
  };

  if (compiler === 'legacy') {
    const legacy = await renderLegacyMarkdown(source.raw);
    return { ...base, ...legacy, diagnostics, extra: { compiler } };
  }

  const scroll = await compileScroll(content, source.file);
  return {
    ...base,
    meta,
    body: content.trim(),
    html: scroll.html,
    headings: scroll.headings,
    diagnostics: [...diagnostics, ...scroll.diagnostics],
    extra: { compiler, ast: scroll.ast },
  };
}
