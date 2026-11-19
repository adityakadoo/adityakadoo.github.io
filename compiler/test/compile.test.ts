import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileNote, type NoteSource } from '../index';

const note = (file: string, body: string, frontmatter = ''): NoteSource => ({
  collection: 'test',
  id: 'x',
  file,
  path: `/tmp/${file}`,
  raw: `---\ntitle: T\n${frontmatter}---\n\n${body}`,
});

const compilerOf = (c: Awaited<ReturnType<typeof compileNote>>) => (c.extra as { compiler: string }).compiler;

test('.md defaults to the legacy compiler', async () => {
  const c = await compileNote(note('a.md', '## Hi\n\ntext\n'));
  assert.equal(compilerOf(c), 'legacy');
  assert.match(c.html, /<h2[^>]*id="hi"/);
});

test('.scroll defaults to the scroll compiler', async () => {
  const c = await compileNote(note('a.scroll', 'Hi\n  text\n'));
  assert.equal(compilerOf(c), 'scroll');
  assert.match(c.html, /<h2 id="hi">Hi<\/h2>/);
  assert.deepEqual(c.headings.map((h) => [h.depth, h.slug]), [[2, 'hi']]);
});

test('frontmatter `compiler:` overrides the extension, both ways', async () => {
  const md = await compileNote(note('a.md', 'Hi\n  text\n', 'compiler: scroll\n'));
  assert.equal(compilerOf(md), 'scroll');
  const sc = await compileNote(note('a.scroll', '## Hi\n', 'compiler: legacy\n'));
  assert.equal(compilerOf(sc), 'legacy');
});

test('unknown `compiler:` value is a diagnostic, not a crash', async () => {
  const c = await compileNote(note('a.scroll', 'text\n', 'compiler: nope\n'));
  assert.equal(c.diagnostics[0].code, 'C001');
});

test('scroll errors become diagnostics with file:line:column, matching the file on disk', async () => {
  // File layout: 3 lines of frontmatter, 1 blank, then #A (5) and the badly indented line (6).
  const c = await compileNote(note('a.scroll', 'A\n   odd\n'));
  assert.equal(c.diagnostics.length, 1);
  const d = c.diagnostics[0];
  assert.equal(d.code, 'S002');
  assert.equal(d.span?.file, 'a.scroll');
  assert.equal(d.span?.start.line, 6);
  assert.match(c.html, /class="compile-error"/);
});

test('frontmatter is preserved untouched in meta', async () => {
  const c = await compileNote(note('a.scroll', 'text\n', 'tags: [a, b]\n'));
  assert.deepEqual(c.meta.tags, ['a', 'b']);
  assert.equal(c.meta.title, 'T');
});
